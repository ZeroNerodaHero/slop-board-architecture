use std::fmt::Write as _;
use std::path::{Path as FsPath, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::chat_videos::{bin, read_capped, refused_or_broken, run, run_heavy, seconds_ms, strip, Failed, RunError, Scratch, COPY_TIMEOUT, MAX_PROBE_OUTPUT, PROBE_TIMEOUT, UNREADABLE};
use crate::finish::Caller;

pub(crate) const KIND: &str = "can't use that kind of video";
pub(crate) const SOUND: &str = "can't use that video's sound";
pub(crate) const NO_VIDEO: &str = "no video in that file";
pub(crate) const TOO_LARGE: &str = "video too large. 4k at most";
pub(crate) const TOO_SLOW: &str = "that video took too long to convert";

const MOST_PIXELS: u64 = 4096 * 2304;
const MP4_DECODERS: &str = "h264,hevc,aac,alac,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be";
const WEBM_DECODERS: &str = "vp8,vp9,opus";
const FRIENDLY_PROFILES: [&str; 4] = ["Constrained Baseline", "Baseline", "Main", "High"];

const CRF: &str = "21";
const PRESET: &str = "medium";
const THREADS: &str = "2";
const SOUND_BITS: u64 = 160_000;
const MOST_BITS: u64 = 60_000_000;
const MOST_GROWTH: u64 = 2;
const LEAST_ROOM: u64 = 4_000_000;
const MUST_TIMEOUT: Duration = Duration::from_secs(600);
const SMALLER_TIMEOUT: Duration = Duration::from_secs(90);
const WORTH_IT: f64 = 0.85;
const SAMPLED_OVER_MS: u64 = 8_000;
const SAMPLE_MS: u64 = 2_000;

const SDR_WHITE: f64 = 203.0;
const HDR_PEAK: f64 = 1000.0;
const LUT_SIDE: usize = 33;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Light {
    Plain,
    Hlg,
    Pq,
}

#[derive(Clone, Debug, PartialEq)]
struct Sound {
    index: usize,
    aac: bool,
    channels: u32,
}

#[derive(Debug, PartialEq)]
pub(crate) struct Picked {
    video: usize,
    friendly: bool,
    light: Light,
    sound: Option<Sound>,
}

#[derive(Debug)]
pub(crate) struct Look {
    pub(crate) picked: Picked,
    pub(crate) duration_ms: Option<u64>,
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct Packets {
    pub(crate) end_ms: Option<u64>,
    video: Vec<Packet>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Packet {
    at_ms: u64,
    bytes: u64,
    key: bool,
}

pub(crate) struct Kept {
    pub(crate) file: PathBuf,
    pub(crate) how: &'static str,
}

pub(crate) struct Job<'a> {
    pub(crate) scratch: &'a Scratch,
    pub(crate) input: &'a FsPath,
    pub(crate) demuxer: &'a str,
    pub(crate) picked: &'a Picked,
    pub(crate) packets: &'a Packets,
    pub(crate) duration_ms: u64,
    pub(crate) max_ms: u64,
    pub(crate) max_bytes: usize,
    pub(crate) caller: &'a Caller,
}

#[derive(Deserialize)]
struct ProbeJson {
    #[serde(default)]
    streams: Vec<Stream>,
    #[serde(default)]
    format: Option<Format>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Stream {
    index: usize,
    codec_type: String,
    codec_name: String,
    profile: String,
    pix_fmt: String,
    color_transfer: String,
    width: u64,
    height: u64,
    channels: u32,
    disposition: Disposition,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Disposition {
    attached_pic: u8,
}

#[derive(Deserialize)]
struct Format {
    duration: Option<String>,
}

pub(crate) fn look(scratch: &Scratch, input: &FsPath, demuxer: &str) -> Result<Look, Failed> {
    let out = scratch.file("streams.json");
    let mut cmd = ffprobe(demuxer);
    cmd.args(["-show_entries", "format=duration:stream=index,codec_type,codec_name,profile,pix_fmt,color_transfer,width,height,channels:stream_disposition=attached_pic", "-of", "json"]).arg(input);
    run(&mut cmd, Some(&out), PROBE_TIMEOUT).map_err(|why| refused_or_broken(why, UNREADABLE))?;
    looked(&read_capped(&out, MAX_PROBE_OUTPUT)?, demuxer)
}

fn ffprobe(demuxer: &str) -> Command {
    let mut cmd = Command::new(bin("FFPROBE", "ffprobe"));
    cmd.args(["-v", "error", "-protocol_whitelist", "file"]).args(local_only(demuxer)).args(["-f", demuxer]);
    cmd
}

fn local_only(demuxer: &str) -> &'static [&'static str] {
    if demuxer == "mov" {
        &["-enable_drefs", "0", "-use_absolute_path", "0"]
    } else {
        &[]
    }
}

fn looked(raw: &[u8], demuxer: &str) -> Result<Look, Failed> {
    let parsed: ProbeJson = serde_json::from_slice(raw).map_err(|e| Failed::Broken(format!("ffprobe json: {e}")))?;
    let duration_ms = parsed.format.and_then(|f| f.duration).as_deref().and_then(seconds_ms);
    Ok(Look { picked: pick(&parsed.streams, demuxer)?, duration_ms })
}

fn pick(streams: &[Stream], demuxer: &str) -> Result<Picked, Failed> {
    let known: Vec<&str> = decoders(demuxer).split(',').collect();
    let usable = |s: &&Stream| known.contains(&s.codec_name.as_str());
    let video = streams.iter().find(|s| s.codec_type == "video" && s.disposition.attached_pic == 0).ok_or(Failed::Refused(NO_VIDEO))?;
    if !usable(&video) {
        return Err(Failed::Refused(KIND));
    }
    if video.width * video.height > MOST_PIXELS {
        return Err(Failed::Refused(TOO_LARGE));
    }
    let light = match video.color_transfer.as_str() {
        "arib-std-b67" => Light::Hlg,
        "smpte2084" => Light::Pq,
        _ => Light::Plain,
    };
    let friendly = video.codec_name == "h264" && matches!(video.pix_fmt.as_str(), "yuv420p" | "yuvj420p") && FRIENDLY_PROFILES.contains(&video.profile.as_str()) && light == Light::Plain;
    let mut sounds = streams.iter().filter(|s| s.codec_type == "audio").peekable();
    let has_sound = sounds.peek().is_some();
    let sound = sounds.find(usable).map(|s| Sound { index: s.index, aac: s.codec_name == "aac", channels: s.channels });
    if has_sound && sound.is_none() {
        return Err(Failed::Refused(SOUND));
    }
    Ok(Picked { video: video.index, friendly, light, sound })
}

fn decoders(demuxer: &str) -> &'static str {
    if demuxer == "mov" {
        MP4_DECODERS
    } else {
        WEBM_DECODERS
    }
}

pub(crate) fn packets(scratch: &Scratch, input: &FsPath, demuxer: &str, picked: &Picked) -> Result<Packets, Failed> {
    let out = scratch.file("packets.csv");
    let mut cmd = ffprobe(demuxer);
    cmd.args(["-show_entries", "packet=stream_index,pts_time,duration_time,size,flags", "-of", "csv=p=0"]).arg(input);
    run(&mut cmd, Some(&out), PROBE_TIMEOUT).map_err(|why| refused_or_broken(why, UNREADABLE))?;
    Ok(packets_in(&String::from_utf8_lossy(&read_capped(&out, MAX_PROBE_OUTPUT)?), picked.video))
}

fn packets_in(csv: &str, stream: usize) -> Packets {
    let mut out = Packets::default();
    let mut end: f64 = 0.0;
    for line in csv.lines() {
        let fields: Vec<&str> = line.split(',').map(str::trim).collect();
        let [index, at, long, bytes, flags, ..] = fields[..] else { continue };
        let Ok(at) = at.parse::<f64>() else { continue };
        let until = at + long.parse::<f64>().unwrap_or(0.0).max(0.0);
        if until.is_finite() {
            end = end.max(until);
        }
        if index.parse() == Ok(stream) {
            out.video.push(Packet { at_ms: (at.max(0.0) * 1000.0) as u64, bytes: bytes.parse().unwrap_or(0), key: flags.starts_with('K') });
        }
    }
    out.end_ms = (end > 0.0).then(|| (end * 1000.0).round() as u64);
    out
}

fn bytes_between(packets: &[Packet], from_ms: u64, to_ms: u64) -> u64 {
    let inside = || packets.iter().filter(|p| (from_ms..to_ms).contains(&p.at_ms));
    let start = if inside().any(|p| p.key) { 0 } else { packets.iter().filter(|p| p.key && p.at_ms < from_ms).max_by_key(|p| p.at_ms).map_or(0, |p| p.bytes) };
    start + inside().map(|p| p.bytes).sum::<u64>()
}

fn reading(input: &FsPath, demuxer: &str, from_ms: Option<u64>) -> Command {
    let mut cmd = Command::new(bin("FFMPEG", "ffmpeg"));
    cmd.args(["-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file", "-filter_threads", THREADS]).args(local_only(demuxer));
    cmd.args(["-codec_whitelist", decoders(demuxer), "-max_pixels", &MOST_PIXELS.to_string(), "-threads", THREADS]);
    if let Some(ms) = from_ms {
        cmd.args(["-ss", &format!("{ms}ms")]);
    }
    cmd.args(["-f", demuxer, "-i"]).arg(input);
    cmd
}

fn aac(cmd: &mut Command, channels: u32) {
    cmd.args(["-c:a", "aac", "-b:a", &SOUND_BITS.to_string()]);
    if channels > 2 {
        cmd.args(["-ac", "2"]);
    }
}

fn finish(cmd: &mut Command, out: &FsPath) {
    strip(cmd);
    cmd.args(["-movflags", "+faststart", "-f", "mp4"]).arg(out);
}

fn size(file: &FsPath) -> u64 {
    std::fs::metadata(file).map_or(0, |m| m.len())
}

pub(crate) fn keep(job: &Job) -> Result<Kept, Failed> {
    if job.picked.friendly {
        let packed = job.scratch.file("packed.mp4");
        match repack(job, &packed) {
            Ok(()) => {
                return Ok(match smaller(job, &packed)? {
                    Some(file) => Kept { file, how: "made smaller" },
                    None => Kept { file: packed, how: "repacked" },
                })
            }
            Err(RunError::Left) => return Err(refused_or_broken(RunError::Left, UNREADABLE)),
            Err(why) => log::info!("video: could not repack ({why}), converting"),
        }
    }
    let file = job.scratch.file("converted.mp4");
    let mut cmd = reading(job.input, job.demuxer, None);
    cmd.args(["-map", &format!("0:{}", job.picked.video)]);
    if let Some(sound) = &job.picked.sound {
        cmd.args(["-map", &format!("0:{}", sound.index)]);
        if sound.aac {
            cmd.args(["-c:a", "copy"]);
        } else {
            aac(&mut cmd, sound.channels);
        }
    }
    cmd.args(["-t", &format!("{}ms", job.max_ms)]);
    picture(&mut cmd, job)?;
    let most = most_bits(job.max_bytes, job.duration_ms).min(room_for(&job.packets.video)).to_string();
    cmd.args(["-maxrate", &most, "-bufsize", &most]);
    finish(&mut cmd, &file);
    match run_heavy(&mut cmd, MUST_TIMEOUT, job.caller) {
        Ok(()) => Ok(Kept { file, how: "converted" }),
        Err(RunError::TimedOut) => Err(Failed::Refused(TOO_SLOW)),
        Err(why) => Err(refused_or_broken(why, UNREADABLE)),
    }
}

fn repack(job: &Job, out: &FsPath) -> Result<(), RunError> {
    let mut cmd = reading(job.input, job.demuxer, None);
    cmd.args(["-map", &format!("0:{}", job.picked.video), "-c:v", "copy"]);
    if let Some(sound) = &job.picked.sound {
        cmd.args(["-map", &format!("0:{}", sound.index)]);
        if sound.aac {
            cmd.args(["-c:a", "copy"]);
        } else {
            aac(&mut cmd, sound.channels);
        }
    }
    finish(&mut cmd, out);
    run_heavy(&mut cmd, COPY_TIMEOUT, job.caller)?;
    if size(out) == 0 {
        return Err(RunError::Exit("an empty copy".to_owned()));
    }
    Ok(())
}

fn picture(cmd: &mut Command, job: &Job) -> Result<(), Failed> {
    let mut filters = "crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0".to_owned();
    if job.picked.light != Light::Plain {
        let table = job.scratch.file("light.cube");
        std::fs::write(&table, light_table(job.picked.light)).map_err(|e| Failed::Broken(format!("write the light table: {e}")))?;
        let _ = write!(
            filters,
            ",scale=in_color_matrix=bt2020:in_range=tv:out_range=pc,format=gbrp10le,lut3d=file='{}':interp=tetrahedral,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709",
            table.display()
        );
    }
    cmd.args(["-vf", &filters, "-fps_mode", "vfr", "-enc_time_base", "1:90000"]);
    cmd.args(["-c:v", "libx264", "-preset", PRESET, "-crf", CRF, "-profile:v", "high", "-pix_fmt", "yuv420p", "-threads", THREADS]);
    Ok(())
}

fn most_bits(max_bytes: usize, duration_ms: u64) -> u64 {
    let all = max_bytes as f64 * 8.0 * 0.94 / (duration_ms as f64 / 1000.0 + 1.0);
    ((all as u64).saturating_sub(SOUND_BITS)).clamp(100_000, MOST_BITS)
}

fn room_for(packets: &[Packet]) -> u64 {
    let mut seconds = std::collections::BTreeMap::<u64, u64>::new();
    for p in packets {
        *seconds.entry(p.at_ms / 1000).or_default() += p.bytes * 8;
    }
    (seconds.into_values().max().unwrap_or(0) * MOST_GROWTH).max(LEAST_ROOM)
}

fn smaller(job: &Job, packed: &FsPath) -> Result<Option<PathBuf>, Failed> {
    if job.duration_ms > SAMPLED_OVER_MS && !promising(job, packed)? {
        return Ok(None);
    }
    let most = (size(packed) as f64 * WORTH_IT) as u64;
    let file = job.scratch.file("smaller.mp4");
    let mut cmd = reading(packed, "mov", None);
    cmd.args(["-map", "0:v:0", "-map", "0:a:0?", "-c:a", "copy"]);
    picture(&mut cmd, job)?;
    cmd.args(["-fs", &most.to_string()]);
    finish(&mut cmd, &file);
    match run_heavy(&mut cmd, SMALLER_TIMEOUT, job.caller) {
        Ok(()) => Ok((1..most).contains(&size(&file)).then_some(file)),
        Err(why) => left_or_none(why),
    }
}

fn left_or_none<T>(why: RunError) -> Result<Option<T>, Failed> {
    if matches!(why, RunError::Left) {
        return Err(refused_or_broken(why, UNREADABLE));
    }
    log::info!("video: not made smaller ({why})");
    Ok(None)
}

fn promising(job: &Job, packed: &FsPath) -> Result<bool, Failed> {
    let (mut made, mut was, begun) = (0, 0, Instant::now());
    let starts = [job.duration_ms / 5, job.duration_ms * 3 / 5];
    for from in starts {
        let out = job.scratch.file("sample.h264");
        let mut cmd = reading(packed, "mov", Some(from));
        cmd.args(["-map", "0:v:0", "-t", &format!("{SAMPLE_MS}ms")]);
        picture(&mut cmd, job)?;
        cmd.args(["-f", "h264"]).arg(&out);
        if let Err(why) = run_heavy(&mut cmd, SMALLER_TIMEOUT, job.caller) {
            return left_or_none::<()>(why).map(|_| false);
        }
        made += size(&out);
        was += bytes_between(&job.packets.video, from, from + SAMPLE_MS);
    }
    let whole = begun.elapsed().mul_f64(job.duration_ms as f64 / (SAMPLE_MS * starts.len() as u64) as f64);
    Ok(made > 0 && (made as f64) < was as f64 * WORTH_IT && whole < SMALLER_TIMEOUT)
}

fn pq_of(nits: f64) -> f64 {
    let y = (nits / 10_000.0).max(0.0).powf(0.159_301_757_812_5);
    ((0.835_937_5 + 18.851_562_5 * y) / (1.0 + 18.687_5 * y)).powf(78.843_75)
}

fn nits_of(pq: f64) -> f64 {
    let e = pq.clamp(0.0, 1.0).powf(1.0 / 78.843_75);
    10_000.0 * ((e - 0.835_937_5).max(0.0) / (18.851_562_5 - 18.687_5 * e)).powf(1.0 / 0.159_301_757_812_5)
}

fn hlg_scene(v: f64) -> f64 {
    if v <= 0.5 {
        v * v / 3.0
    } else {
        (((v - 0.559_910_73) / 0.178_832_77).exp() + 0.284_668_92) / 12.0
    }
}

fn shown_nits(light: Light, rgb: [f64; 3]) -> [f64; 3] {
    match light {
        Light::Pq => rgb.map(nits_of),
        _ => {
            let scene = rgb.map(hlg_scene);
            let y = 0.2627 * scene[0] + 0.6780 * scene[1] + 0.0593 * scene[2];
            scene.map(|c| HDR_PEAK * y.powf(0.2) * c)
        }
    }
}

fn rolled_off(nits: f64) -> f64 {
    let top = pq_of(HDR_PEAK);
    let most = pq_of(SDR_WHITE) / top;
    let knee = 1.5 * most - 0.5;
    let e = (pq_of(nits) / top).min(1.0);
    if e < knee {
        return nits;
    }
    let t = (e - knee) / (1.0 - knee);
    let (t2, t3) = (t * t, t * t * t);
    nits_of(((2.0 * t3 - 3.0 * t2 + 1.0) * knee + (t3 - 2.0 * t2 + t) * (1.0 - knee) + (3.0 * t2 - 2.0 * t3) * most) * top)
}

fn plain_colour(light: Light, rgb: [f64; 3]) -> [f64; 3] {
    let nits = shown_nits(light, rgb);
    let brightest = nits.iter().fold(0.0_f64, |m, c| m.max(*c));
    let scale = if brightest > 0.0 { rolled_off(brightest) / brightest / SDR_WHITE } else { 0.0 };
    let [r, g, b] = nits.map(|c| c * scale);
    [1.6605 * r - 0.5876 * g - 0.0728 * b, -0.1246 * r + 1.1329 * g - 0.0083 * b, -0.0182 * r - 0.1006 * g + 1.1187 * b].map(|c| c.clamp(0.0, 1.0).powf(1.0 / 2.2))
}

fn light_table(light: Light) -> String {
    let mut out = format!("LUT_3D_SIZE {LUT_SIDE}\n");
    let step = |n: usize| n as f64 / (LUT_SIDE - 1) as f64;
    for b in 0..LUT_SIDE {
        for g in 0..LUT_SIDE {
            for r in 0..LUT_SIDE {
                let [r, g, b] = plain_colour(light, [step(r), step(g), step(b)]);
                let _ = writeln!(out, "{r:.6} {g:.6} {b:.6}");
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat_videos::tests::{have_ffmpeg, made};
    use crate::chat_videos::{Limits, Ready, BOARD_LIMITS};

    const PLACE: &str = "+37.3349-122.0090/";

    fn stream(kind: &str, codec: &str) -> Stream {
        Stream { codec_type: kind.into(), codec_name: codec.into(), profile: "High".into(), pix_fmt: "yuv420p".into(), width: 1920, height: 1080, channels: 2, ..Stream::default() }
    }

    #[test]
    fn only_a_video_every_browser_plays_is_friendly() {
        let friendly = |change: fn(&mut Stream)| {
            let mut video = stream("video", "h264");
            change(&mut video);
            pick(&[video], "mov").unwrap().friendly
        };
        assert!(friendly(|_| {}));
        assert!(!friendly(|v| v.codec_name = "hevc".into()));
        assert!(!friendly(|v| v.pix_fmt = "yuv420p10le".into()));
        assert!(!friendly(|v| v.pix_fmt = "yuv444p".into()));
        assert!(!friendly(|v| v.profile = "High 4:4:4 Predictive".into()));
        assert!(!friendly(|v| v.color_transfer = "arib-std-b67".into()));
        assert!(!friendly(|v| v.color_transfer = "smpte2084".into()));
    }

    #[test]
    fn kinds_nobody_asked_for_are_refused() {
        let why = |streams: &[Stream], demuxer: &str| pick(streams, demuxer).map(|_| ()).unwrap_err();
        assert_eq!(why(&[stream("video", "av1")], "mov"), Failed::Refused(KIND));
        assert_eq!(why(&[stream("video", "prores")], "mov"), Failed::Refused(KIND));
        assert_eq!(why(&[stream("video", "h264")], "matroska"), Failed::Refused(KIND));
        assert_eq!(why(&[stream("video", "h264"), stream("audio", "opus")], "mov"), Failed::Refused(SOUND));
        assert_eq!(why(&[stream("audio", "aac")], "mov"), Failed::Refused(NO_VIDEO));
        assert_eq!(why(&[Stream { width: 7680, height: 4320, ..stream("video", "hevc") }], "mov"), Failed::Refused(TOO_LARGE));
        assert!(pick(&[Stream { width: 3840, height: 2160, ..stream("video", "hevc") }], "mov").is_ok());
        let cover = Stream { disposition: Disposition { attached_pic: 1 }, ..stream("video", "mjpeg") };
        assert_eq!(why(&[cover], "mov"), Failed::Refused(NO_VIDEO));
    }

    #[test]
    fn the_sound_every_phone_plays_is_taken_over_the_spatial_one() {
        let streams = [stream("video", "hevc"), Stream { index: 1, channels: 4, ..stream("audio", "apac") }, stream("data", "bin_data"), Stream { index: 3, ..stream("audio", "aac") }];
        assert_eq!(pick(&streams, "mov").unwrap().sound, Some(Sound { index: 3, aac: true, channels: 2 }));
    }

    #[test]
    fn the_bytes_of_a_stretch_count_the_key_picture_it_starts_from() {
        let read = packets_in("0,0.0,0.5,1000,K__\n1,0.0,0.5,70,K__\n0,0.5,0.5,10,___\n0,1.0,0.5,20,___\n0,N/A,0.5,9,___\n0,2.0,0.5,900,K__\n", 0);
        assert_eq!(read.end_ms, Some(2_500));
        assert_eq!(read.video.len(), 4);
        assert_eq!(bytes_between(&read.video, 500, 1_500), 1_030);
        assert_eq!(bytes_between(&read.video, 1_000, 2_500), 920);
    }

    #[test]
    fn a_converted_video_gets_twice_its_busiest_second() {
        let second = |at_ms, bytes| Packet { at_ms, bytes, key: true };
        assert_eq!(room_for(&[second(0, 500_000), second(900, 500_000), second(1_000, 100)]), 16_000_000);
        assert_eq!(room_for(&[second(0, 100)]), LEAST_ROOM);
    }

    #[test]
    fn a_converted_video_cannot_outgrow_its_limit() {
        for (bytes, ms) in [(10usize << 20, 30_000u64), (25 << 20, 120_000), (10 << 20, 3_000)] {
            let all = (most_bits(bytes, ms) + SOUND_BITS) as f64 / 8.0 * (ms as f64 / 1000.0 + 1.0);
            assert!(all < bytes as f64 * 0.95, "{bytes} {ms}: {all}");
        }
    }

    #[test]
    fn hdr_light_lands_on_normal_colours() {
        for light in [Light::Hlg, Light::Pq] {
            let white = if light == Light::Hlg { 0.75 } else { pq_of(SDR_WHITE) };
            assert!(plain_colour(light, [0.0; 3]).iter().all(|c| *c < 0.001), "black stays black");
            let paper = plain_colour(light, [white; 3]);
            assert!(paper.iter().all(|c| (0.80..0.95).contains(c)), "{light:?} paper white {paper:?}");
            assert!(paper.iter().all(|c| (c - paper[0]).abs() < 0.005), "{light:?} grey keeps no tint {paper:?}");
            let steps: Vec<f64> = (0..=20).map(|n| plain_colour(light, [f64::from(n) / 20.0; 3])[0]).collect();
            assert!(steps.windows(2).all(|w| w[1] >= w[0] - 1e-9), "{light:?} {steps:?}");
            assert!(steps[20] > 0.98, "{light:?} {steps:?}");
        }
        assert_eq!(light_table(Light::Hlg).lines().count(), LUT_SIDE.pow(3) + 1);
    }

    fn shot(scratch: &Scratch, name: &str, args: &[&str]) -> Vec<u8> {
        let out = scratch.file(name);
        let status = Command::new(bin("FFMPEG", "ffmpeg")).args(["-nostdin", "-v", "error", "-y"]).args(args).arg(&out).status().expect("ffmpeg");
        assert!(status.success(), "ffmpeg made no {name}");
        std::fs::read(&out).unwrap()
    }

    fn turned(mut file: Vec<u8>, height: u32) -> Vec<u8> {
        let at = file.windows(4).position(|w| w == b"tkhd").unwrap() + 44;
        let matrix = [0, 1 << 16, 0, -(1i32 << 16), 0, 0, (height << 16) as i32, 0, 1 << 30];
        file[at..at + 36].copy_from_slice(&matrix.iter().flat_map(|n| n.to_be_bytes()).collect::<Vec<u8>>());
        file
    }

    #[derive(Deserialize)]
    struct Told {
        streams: Vec<serde_json::Value>,
    }

    fn told(scratch: &Scratch, ready: &Ready) -> Vec<serde_json::Value> {
        let file = scratch.file("kept.mp4");
        std::fs::write(&file, &ready.video).unwrap();
        let out = Command::new(bin("FFPROBE", "ffprobe"))
            .args(["-v", "error", "-count_packets", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,color_transfer,nb_read_packets,channels", "-of", "json"])
            .arg(&file)
            .output()
            .unwrap();
        serde_json::from_slice::<Told>(&out.stdout).unwrap().streams
    }

    fn frame(scratch: &Scratch, ready: &Ready) -> image::RgbImage {
        let file = scratch.file("shown.mp4");
        std::fs::write(&file, &ready.video).unwrap();
        let png = shot(scratch, "shown.png", &["-ss", "0.5", "-i", &file.display().to_string(), "-frames:v", "1"]);
        image::load_from_memory(&png).unwrap().to_rgb8()
    }

    fn bare(ready: &Ready) -> bool {
        let has = |what: &[u8]| ready.video.windows(what.len()).any(|w| w == what);
        !has(PLACE.as_bytes()) && !has(b"Apple") && !has(b"iPhone")
    }

    const HALVES: &str = "color=c=red:s=160x120:r=30:d=2[a];color=c=blue:s=160x120:r=30:d=2[b];[a][b]hstack";

    #[test]
    fn an_iphone_video_comes_out_upright_and_bare() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let place = format!("location={PLACE}");
        let quicktime = format!("com.apple.quicktime.location.ISO6709={PLACE}");
        let file = shot(
            &scratch,
            "a.mov",
            &[
                "-f",
                "lavfi",
                "-i",
                HALVES,
                "-f",
                "lavfi",
                "-i",
                "sine=duration=2",
                "-c:v",
                "libx265",
                "-x265-params",
                "log-level=error",
                "-pix_fmt",
                "yuv420p",
                "-tag:v",
                "hvc1",
                "-c:a",
                "aac",
                "-timecode",
                "00:00:00:00",
                "-movflags",
                "use_metadata_tags",
                "-metadata",
                &place,
                "-metadata",
                &quicktime,
                "-metadata",
                "com.apple.quicktime.make=Apple",
                "-metadata",
                "com.apple.quicktime.model=iPhone",
            ],
        );
        assert!(file.windows(PLACE.len()).any(|w| w == PLACE.as_bytes()), "the clip says where it was made");
        let ready = made(&turned(file, 120), "video/mp4", BOARD_LIMITS).expect("an iphone video");
        assert_eq!((ready.mime, ready.how, ready.size), ("video/mp4", "converted", Some((120, 320))));
        assert!(bare(&ready), "nothing says where or with what it was made");
        let streams = told(&scratch, &ready);
        assert_eq!(streams.len(), 2, "{streams:?}");
        assert_eq!((&streams[0]["codec_name"], &streams[0]["pix_fmt"], &streams[1]["codec_name"]), (&"h264".into(), &"yuv420p".into(), &"aac".into()));
        assert_eq!((&streams[0]["width"], &streams[0]["height"], &streams[0]["nb_read_packets"]), (&120.into(), &320.into(), &"60".into()));
        let shown = frame(&scratch, &ready);
        let (top, bottom) = (shown.get_pixel(60, 40).0, shown.get_pixel(60, 280).0);
        assert!(top[0] > 200 && top[2] < 60 && bottom[2] > 200 && bottom[0] < 60, "red goes on top: {top:?} {bottom:?}");
        let at = |kind: &[u8]| ready.video.windows(4).position(|w| w == kind).unwrap();
        assert!(at(b"moov") < at(b"mdat"), "the index is in front");
    }

    #[test]
    fn an_hdr_video_keeps_normal_colours() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let hdr = |name: &str, picture: &str, light: &str| {
            let params = format!("log-level=error:colorprim=bt2020:transfer={light}:colormatrix=bt2020nc");
            let args = [
                "-f",
                "lavfi",
                "-i",
                picture,
                "-vf",
                "scale=out_color_matrix=bt2020,format=yuv420p10le",
                "-c:v",
                "libx265",
                "-x265-params",
                &params,
                "-color_primaries",
                "bt2020",
                "-color_trc",
                light,
                "-colorspace",
                "bt2020nc",
                "-tag:v",
                "hvc1",
            ];
            let ready = made(&shot(&scratch, name, &args), "video/mp4", BOARD_LIMITS).expect("an hdr video");
            let video = told(&scratch, &ready).remove(0);
            assert_eq!((&video["pix_fmt"], &video["color_transfer"], ready.how), (&"yuv420p".into(), &"bt709".into(), "converted"));
            frame(&scratch, &ready).get_pixel(60, 60).0
        };
        let near = |shown: [u8; 3], light: Light, code: [f64; 3]| {
            let want = plain_colour(light, code).map(|c| (c * 255.0) as i32);
            assert!(shown.iter().zip(want).all(|(got, want)| (i32::from(*got) - want).abs() <= 6), "{light:?} {code:?}: {shown:?}, not {want:?}");
        };
        let flat = |hex: &str| format!("color=c=0x{hex}:s=160x120:r=10:d=1");
        near(hdr("paper.mov", &flat("BFBFBF"), "arib-std-b67"), Light::Hlg, [191.0 / 255.0; 3]);
        near(hdr("skin.mov", &flat("A08070"), "arib-std-b67"), Light::Hlg, [160.0 / 255.0, 128.0 / 255.0, 112.0 / 255.0]);
        near(hdr("pq.mov", &flat("806050"), "smpte2084"), Light::Pq, [128.0 / 255.0, 96.0 / 255.0, 80.0 / 255.0]);
        let black = hdr("black.mov", &flat("000000"), "arib-std-b67");
        assert!(black.iter().all(|c| *c <= 4), "black is not washed out: {black:?}");
    }

    #[test]
    fn uneven_frames_keep_their_times() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let uneven = "testsrc=size=160x120:rate=60:duration=3,select='lt(t,1)+not(mod(n,4))'";
        let file = shot(&scratch, "uneven.mov", &["-f", "lavfi", "-i", uneven, "-fps_mode", "vfr", "-c:v", "libx265", "-x265-params", "log-level=error", "-pix_fmt", "yuv420p", "-tag:v", "hvc1"]);
        let ready = made(&file, "video/mp4", BOARD_LIMITS).expect("no sound, uneven frames");
        assert!((2_900..=3_100).contains(&ready.duration_ms), "{}", ready.duration_ms);
        let streams = told(&scratch, &ready);
        assert_eq!((streams.len(), &streams[0]["nb_read_packets"]), (1, &"90".into()));
    }

    #[test]
    fn a_plain_mov_is_only_put_in_a_new_box() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let args = [
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=160x120:rate=30:duration=2",
            "-f",
            "lavfi",
            "-i",
            "sine=duration=2",
            "-c:v",
            "libx264",
            "-crf",
            "34",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "pcm_s16le",
            "-ac",
            "2",
        ];
        let ready = made(&shot(&scratch, "plain.mov", &args), "video/mp4", BOARD_LIMITS).expect("h.264 in a mov");
        assert_eq!((ready.mime, ready.how), ("video/mp4", "repacked"));
        let streams = told(&scratch, &ready);
        assert_eq!((&streams[0]["codec_name"], &streams[1]["codec_name"]), (&"h264".into(), &"aac".into()), "sound browsers cannot play is changed");
    }

    #[test]
    fn a_wasteful_mp4_is_made_smaller_and_keeps_its_size() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        for seconds in ["2", "12"] {
            let picture = format!("testsrc=size=321x240:rate=10:duration={seconds},crop=320:240,noise=alls=6:allf=t");
            let file = shot(&scratch, "big.mp4", &["-f", "lavfi", "-i", &picture, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "4", "-pix_fmt", "yuv420p"]);
            let ready = made(&file, "video/mp4", BOARD_LIMITS).expect("a wasteful mp4");
            assert_eq!((ready.how, ready.size), ("made smaller", Some((320, 240))), "{seconds}s");
            assert!((ready.video.len() as f64) < file.len() as f64 * WORTH_IT);
        }
    }

    #[test]
    fn a_video_with_an_odd_side_is_taken() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let file = shot(&scratch, "odd.webm", &["-f", "lavfi", "-i", "testsrc=size=161x121:rate=10:duration=1", "-c:v", "libvpx", "-deadline", "realtime", "-b:v", "100k"]);
        assert_eq!(made(&file, "video/webm", BOARD_LIMITS).expect("an odd webm").size, Some((160, 120)));
    }

    #[test]
    fn a_heavy_video_is_squeezed_under_its_limit() {
        if !have_ffmpeg() {
            return;
        }
        let scratch = Scratch::new().unwrap();
        let noisy = "testsrc=size=320x240:rate=30:duration=4,noise=alls=60:allf=t";
        let file = shot(
            &scratch,
            "noisy.mov",
            &["-f", "lavfi", "-i", noisy, "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-crf", "20", "-pix_fmt", "yuv420p", "-tag:v", "hvc1"],
        );
        let limits = Limits { max_bytes: 700_000, ..BOARD_LIMITS };
        let ready = made(&file, "video/mp4", limits).expect("a heavy video");
        assert!(ready.video.len() < limits.max_bytes, "{}", ready.video.len());
        assert!(ready.video.len() > limits.max_bytes / 2, "{}", ready.video.len());
    }
}
