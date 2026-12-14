use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const MAX_ZONES: usize = 8;
const MAX_FANS: usize = 4;
const X86_CPU_CHIPS: [&str; 3] = ["coretemp", "k10temp", "zenpower"];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Sensors {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cpu_temp: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cpu_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) core_temp: Option<f64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) zones: Vec<Reading>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) fans: Vec<Reading>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cpu_mhz: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cpu_mhz_max: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) battery: Option<Battery>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) throttles: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) throttled: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub(crate) struct Reading {
    pub(crate) name: String,
    pub(crate) value: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub(crate) struct Battery {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) pct: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) watts: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) ac: Option<bool>,
}

struct Chip {
    name: String,
    temps: Vec<(Option<String>, f64)>,
    fans: Vec<(Option<String>, f64)>,
}

impl Chip {
    fn hottest(&self) -> Option<f64> {
        self.temps.iter().map(|(_, c)| *c).reduce(f64::max)
    }

    fn labelled(&self, want: impl Fn(&str) -> bool) -> Option<f64> {
        self.temps.iter().filter(|(l, _)| l.as_deref().is_some_and(&want)).map(|(_, c)| *c).reduce(f64::max)
    }
}

struct Cpu {
    temp: f64,
    from: String,
    core: Option<f64>,
    chips: Vec<String>,
    zone: Option<String>,
}

fn read_str(p: &Path) -> Option<String> {
    std::fs::read_to_string(p).ok().map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

fn read_num(p: &Path) -> Option<f64> {
    read_str(p)?.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn celsius(p: &Path) -> Option<f64> {
    read_num(p).map(|m| round1(m / 1000.0)).filter(|c| *c > 0.0 && *c < 150.0)
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn natural(p: &Path) -> (String, u64) {
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    let digits = name.len() - name.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let (stem, n) = name.split_at(name.len() - digits);
    (stem.to_owned(), n.parse().unwrap_or(0))
}

fn entries(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    out.sort_by_key(|p| natural(p));
    out
}

fn file_name(p: &Path) -> &str {
    p.file_name().and_then(|n| n.to_str()).unwrap_or_default()
}

fn attrs(dir: &Path, chip: &mut Chip) {
    for f in entries(dir) {
        let file = file_name(&f);
        if let Some(i) = file.strip_prefix("temp").and_then(|r| r.strip_suffix("_input")) {
            if let Some(c) = celsius(&f) {
                chip.temps.push((read_str(&dir.join(format!("temp{i}_label"))), c));
            }
        } else if let Some(i) = file.strip_prefix("fan").and_then(|r| r.strip_suffix("_input")) {
            if let Some(rpm) = read_num(&f).filter(|r| *r >= 0.0 && *r < 30000.0) {
                chip.fans.push((read_str(&dir.join(format!("fan{i}_label"))), rpm));
            }
        }
    }
}

fn chips(sys: &Path) -> Vec<Chip> {
    let mut out = vec![];
    for dir in entries(&sys.join("class/hwmon")) {
        let Some(name) = read_str(&dir.join("name")).or_else(|| read_str(&dir.join("device/name"))) else { continue };
        let mut chip = Chip { name, temps: vec![], fans: vec![] };
        attrs(&dir, &mut chip);
        if chip.temps.is_empty() && chip.fans.is_empty() {
            attrs(&dir.join("device"), &mut chip);
        }
        if !chip.temps.is_empty() || !chip.fans.is_empty() {
            out.push(chip);
        }
    }
    out
}

fn zones(sys: &Path) -> Vec<(String, f64)> {
    entries(&sys.join("class/thermal"))
        .into_iter()
        .filter(|d| file_name(d).starts_with("thermal_zone"))
        .filter_map(|d| Some((read_str(&d.join("type"))?, celsius(&d.join("temp"))?)))
        .collect()
}

fn norm(name: &str) -> String {
    name.to_ascii_lowercase().replace('-', "_")
}

fn arm_cpu(name: &str) -> bool {
    let n = norm(name);
    (n.contains("cpu") && n.contains("thermal")) || n.starts_with("soc_thermal") || n == "soc"
}

fn max_of(it: impl Iterator<Item = f64>) -> Option<f64> {
    it.reduce(f64::max)
}

fn pick_cpu(chips: &[Chip], zones: &[(String, f64)]) -> Option<Cpu> {
    for driver in X86_CPU_CHIPS {
        let mine: Vec<&Chip> = chips.iter().filter(|c| c.name == driver).collect();
        if mine.is_empty() {
            continue;
        }
        let (want, cores): (&[&str], fn(&str) -> bool) = match driver {
            "coretemp" => (&["Package id"], |l| l.starts_with("Core ")),
            _ => (&["Tdie", "Tctl"], |l| l.starts_with("Tccd")),
        };
        let core = max_of(mine.iter().filter_map(|c| c.labelled(cores)));
        let picked = want.iter().find_map(|w| {
            let v = max_of(mine.iter().filter_map(|c| c.labelled(|l| l.starts_with(w))))?;
            let label = mine.iter().flat_map(|c| c.temps.iter()).find_map(|(l, _)| l.as_deref().filter(|l| l.starts_with(w)))?;
            Some((v, format!("{driver} {label}")))
        });
        let (temp, from) = match picked {
            Some(p) => p,
            None => (core.or_else(|| max_of(mine.iter().filter_map(|c| c.hottest())))?, driver.to_owned()),
        };
        return Some(Cpu { temp, from, core, chips: vec![driver.to_owned()], zone: None });
    }
    let arm: Vec<&Chip> = chips.iter().filter(|c| arm_cpu(&c.name)).collect();
    if let Some(temp) = max_of(arm.iter().filter_map(|c| c.hottest())) {
        let names: Vec<String> = arm.iter().map(|c| c.name.clone()).collect();
        return Some(Cpu { temp, from: names[0].clone(), core: None, chips: names, zone: None });
    }
    let zone = |want: &dyn Fn(&str) -> bool| zones.iter().find(|(t, _)| want(t)).cloned();
    if let Some((t, temp)) = zone(&|t| t == "x86_pkg_temp").or_else(|| zone(&arm_cpu)) {
        return Some(Cpu { temp, from: t.clone(), core: None, chips: vec![], zone: Some(t) });
    }
    if let Some(c) = chips.iter().find(|c| c.name == "acpitz") {
        return Some(Cpu { temp: c.hottest()?, from: "acpitz".into(), core: None, chips: vec!["acpitz".into()], zone: Some("acpitz".into()) });
    }
    let (t, temp) = zone(&|t| t == "acpitz")?;
    Some(Cpu { temp, from: t.clone(), core: None, chips: vec![], zone: Some(t) })
}

fn unique(out: &mut Vec<Reading>, name: &str, value: f64) {
    let mut n = name.to_owned();
    let mut i = 2;
    while out.iter().any(|r| r.name == n) {
        n = format!("{name} {i}");
        i += 1;
    }
    out.push(Reading { name: n, value });
}

fn other_zones(chips: &[Chip], zones: &[(String, f64)], cpu: Option<&Cpu>) -> Vec<Reading> {
    let used: Vec<String> = cpu.map(|c| c.chips.iter().chain(c.zone.iter()).map(|n| norm(n)).collect()).unwrap_or_default();
    let skip = |name: &str| {
        let n = norm(name);
        used.contains(&n) || X86_CPU_CHIPS.contains(&n.as_str()) || n == "x86_pkg_temp" || (arm_cpu(name) && cpu.is_some())
    };
    let mut out = vec![];
    for c in chips.iter().filter(|c| !skip(&c.name)) {
        let v = c.labelled(|l| l == "Composite").or_else(|| c.hottest());
        if let Some(v) = v {
            unique(&mut out, &c.name, v);
        }
    }
    let chip_names: Vec<String> = chips.iter().map(|c| norm(&c.name)).collect();
    for (t, v) in zones.iter().filter(|(t, _)| !skip(t) && !chip_names.contains(&norm(t))) {
        unique(&mut out, t, *v);
    }
    out.truncate(MAX_ZONES);
    out
}

fn fans(chips: &[Chip]) -> Vec<Reading> {
    let mut out = vec![];
    for c in chips {
        for (label, rpm) in &c.fans {
            unique(&mut out, label.as_deref().unwrap_or(&c.name), *rpm);
        }
    }
    out.truncate(MAX_FANS);
    out
}

fn cpus(sys: &Path) -> Vec<PathBuf> {
    entries(&sys.join("devices/system/cpu")).into_iter().filter(|d| file_name(d).strip_prefix("cpu").is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))).collect()
}

fn clock(cpus: &[PathBuf]) -> (Option<f64>, Option<f64>) {
    let cur: Vec<f64> = cpus.iter().filter_map(|c| read_num(&c.join("cpufreq/scaling_cur_freq"))).filter(|k| *k > 0.0).collect();
    let avg = (!cur.is_empty()).then(|| (cur.iter().sum::<f64>() / cur.len() as f64 / 1000.0).round());
    let max = max_of(cpus.iter().filter_map(|c| read_num(&c.join("cpufreq/cpuinfo_max_freq"))).filter(|k| *k > 0.0)).map(|k| (k / 1000.0).round());
    (avg, max)
}

fn throttles(cpus: &[PathBuf]) -> Option<u64> {
    let mut cores: HashMap<(String, String), u64> = HashMap::new();
    let mut packages: HashMap<String, u64> = HashMap::new();
    let mut any = false;
    for c in cpus {
        let pkg = read_str(&c.join("topology/physical_package_id")).unwrap_or_default();
        let core = read_str(&c.join("topology/core_id")).unwrap_or_else(|| file_name(c).to_owned());
        let count = |f: &str| read_num(&c.join("thermal_throttle").join(f)).map(|v| v.max(0.0) as u64);
        if let Some(n) = count("core_throttle_count") {
            any = true;
            let e = cores.entry((pkg.clone(), core)).or_default();
            *e = (*e).max(n);
        }
        if let Some(n) = count("package_throttle_count") {
            any = true;
            let e = packages.entry(pkg).or_default();
            *e = (*e).max(n);
        }
    }
    any.then(|| cores.values().sum::<u64>() + packages.values().sum::<u64>())
}

fn battery(sys: &Path) -> Option<Battery> {
    let mut pcts = vec![];
    let mut watts: Option<f64> = None;
    let mut states: Vec<String> = vec![];
    let mut ac: Option<bool> = None;
    let mut found = false;
    for d in entries(&sys.join("class/power_supply")) {
        let kind = read_str(&d.join("type")).unwrap_or_default();
        if kind == "Mains" {
            if let Some(on) = read_num(&d.join("online")) {
                ac = Some(ac.unwrap_or(false) || on > 0.0);
            }
            continue;
        }
        if kind != "Battery" || read_str(&d.join("scope")).is_some_and(|s| s == "Device") {
            continue;
        }
        found = true;
        if let Some(p) = read_num(&d.join("capacity")).filter(|p| (0.0..=100.0).contains(p)) {
            pcts.push(p);
        }
        if let Some(s) = read_str(&d.join("status")) {
            states.push(s.to_ascii_lowercase());
        }
        let w = read_num(&d.join("power_now"))
            .map(|uw| uw.abs() / 1e6)
            .or_else(|| Some(read_num(&d.join("current_now"))?.abs() * read_num(&d.join("voltage_now"))?.abs() / 1e12));
        if let Some(w) = w {
            watts = Some(watts.unwrap_or(0.0) + w);
        }
    }
    if !found {
        return None;
    }
    let status = ["charging", "discharging"].iter().find(|s| states.iter().any(|x| x == *s)).map(|s| s.to_string()).or_else(|| states.into_iter().find(|s| s != "unknown"));
    Some(Battery { pct: (!pcts.is_empty()).then(|| round1(pcts.iter().sum::<f64>() / pcts.len() as f64)), status, watts: watts.map(|w| (w * 100.0).round() / 100.0), ac })
}

pub(crate) fn read(sys: &Path, prev_throttles: Option<u64>) -> Option<Sensors> {
    let chips = chips(sys);
    let zones = zones(sys);
    let cpu = pick_cpu(&chips, &zones);
    let cpus = cpus(sys);
    let (cpu_mhz, cpu_mhz_max) = clock(&cpus);
    let throttles = throttles(&cpus);
    let s = Sensors {
        cpu_temp: cpu.as_ref().map(|c| c.temp),
        cpu_from: cpu.as_ref().map(|c| c.from.clone()),
        core_temp: cpu.as_ref().and_then(|c| c.core),
        zones: other_zones(&chips, &zones, cpu.as_ref()),
        fans: fans(&chips),
        cpu_mhz,
        cpu_mhz_max,
        battery: battery(sys),
        throttles,
        throttled: match (prev_throttles, throttles) {
            (Some(a), Some(b)) => Some(b.saturating_sub(a)),
            _ => None,
        },
    };
    (s != Sensors::default()).then_some(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tree(PathBuf);

    impl Tree {
        fn new(tag: &str) -> Tree {
            let dir = std::env::temp_dir().join(format!("sensors-{tag}-{}-{}", std::process::id(), rand::random::<u32>()));
            std::fs::create_dir_all(&dir).unwrap();
            Tree(dir)
        }

        fn put(&self, rel: &str, body: &str) -> &Tree {
            let p = self.0.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, format!("{body}\n")).unwrap();
            self
        }

        fn chip(&self, n: u32, name: &str, temps: &[(Option<&str>, i64)], fans: &[i64]) -> &Tree {
            let d = format!("class/hwmon/hwmon{n}");
            self.put(&format!("{d}/name"), name);
            for (i, (label, mc)) in temps.iter().enumerate() {
                self.put(&format!("{d}/temp{}_input", i + 1), &mc.to_string());
                if let Some(l) = label {
                    self.put(&format!("{d}/temp{}_label", i + 1), l);
                }
            }
            for (i, rpm) in fans.iter().enumerate() {
                self.put(&format!("{d}/fan{}_input", i + 1), &rpm.to_string());
            }
            self
        }

        fn zone(&self, n: u32, kind: &str, mc: i64) -> &Tree {
            self.put(&format!("class/thermal/thermal_zone{n}/type"), kind).put(&format!("class/thermal/thermal_zone{n}/temp"), &mc.to_string())
        }

        fn cpu(&self, n: u32, khz: u64, max_khz: u64, core: u32, throttles: Option<(u64, u64)>) -> &Tree {
            let d = format!("devices/system/cpu/cpu{n}");
            self.put(&format!("{d}/cpufreq/scaling_cur_freq"), &khz.to_string()).put(&format!("{d}/cpufreq/cpuinfo_max_freq"), &max_khz.to_string());
            self.put(&format!("{d}/topology/physical_package_id"), "0").put(&format!("{d}/topology/core_id"), &core.to_string());
            if let Some((c, p)) = throttles {
                self.put(&format!("{d}/thermal_throttle/core_throttle_count"), &c.to_string()).put(&format!("{d}/thermal_throttle/package_throttle_count"), &p.to_string());
            }
            self
        }
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn names(r: &[Reading]) -> Vec<(&str, f64)> {
        r.iter().map(|r| (r.name.as_str(), r.value)).collect()
    }

    #[test]
    fn an_intel_thinkpad_reads_package_cores_zones_fan_battery_clock_and_throttles() {
        let t = Tree::new("intel");
        t.chip(0, "acpitz", &[(None, 51000)], &[])
            .chip(1, "BAT0", &[], &[])
            .chip(2, "pch_cannonlake", &[(None, 48500)], &[])
            .chip(3, "coretemp", &[(Some("Package id 0"), 68000), (Some("Core 0"), 66000), (Some("Core 1"), 72000), (Some("Core 2"), 64000), (Some("Core 3"), 65000)], &[])
            .chip(4, "thinkpad", &[(Some("CPU"), 67000), (Some("GPU"), 0), (None, 55000)], &[3100])
            .chip(5, "nvme", &[(Some("Composite"), 41850), (Some("Sensor 1"), 52850)], &[])
            .chip(10, "iwlwifi_1", &[], &[])
            .zone(0, "acpitz", 51000)
            .zone(1, "pch_cannonlake", 48500)
            .zone(2, "INT3400 Thermal", 20000)
            .zone(3, "x86_pkg_temp", 68000)
            .zone(4, "B0D4", 67000)
            .put("class/power_supply/AC/type", "Mains")
            .put("class/power_supply/AC/online", "1")
            .put("class/power_supply/BAT0/type", "Battery")
            .put("class/power_supply/BAT0/capacity", "84")
            .put("class/power_supply/BAT0/status", "Charging")
            .put("class/power_supply/BAT0/power_now", "7250000")
            .put("class/power_supply/hidpp_battery_0/type", "Battery")
            .put("class/power_supply/hidpp_battery_0/scope", "Device")
            .put("class/power_supply/hidpp_battery_0/capacity", "10");
        for (cpu, core, khz) in [(0, 0, 1800000), (1, 1, 2200000), (2, 2, 2000000), (3, 3, 2400000), (4, 0, 1800000), (5, 1, 2200000), (6, 2, 2000000), (7, 3, 2400000)] {
            t.cpu(cpu, khz, 4200000, core, Some((cpu as u64 % 4, 5)));
        }
        let s = read(&t.0, Some(9)).unwrap();
        assert_eq!(s.cpu_temp, Some(68.0));
        assert_eq!(s.cpu_from.as_deref(), Some("coretemp Package id 0"));
        assert_eq!(s.core_temp, Some(72.0));
        assert_eq!(names(&s.zones), vec![("acpitz", 51.0), ("pch_cannonlake", 48.5), ("thinkpad", 67.0), ("nvme", 41.9), ("INT3400 Thermal", 20.0), ("B0D4", 67.0)]);
        assert_eq!(names(&s.fans), vec![("thinkpad", 3100.0)]);
        assert_eq!(s.cpu_mhz, Some(2100.0));
        assert_eq!(s.cpu_mhz_max, Some(4200.0));
        assert_eq!(s.throttles, Some(0 + 1 + 2 + 3 + 5));
        assert_eq!(s.throttled, Some(2));
        assert_eq!(s.battery, Some(Battery { pct: Some(84.0), status: Some("charging".into()), watts: Some(7.25), ac: Some(true) }));
    }

    #[test]
    fn an_amd_box_takes_tdie_over_tctl_and_the_hottest_ccd_as_the_core() {
        let t = Tree::new("amd");
        t.chip(0, "nvme", &[(Some("Composite"), 38850)], &[])
            .chip(1, "k10temp", &[(Some("Tctl"), 74500), (Some("Tdie"), 64500), (Some("Tccd1"), 61250), (Some("Tccd2"), 66000)], &[])
            .chip(2, "nct6798", &[(Some("SYSTIN"), 33000), (Some("CPUTIN"), 41000)], &[1210, 0, 860])
            .chip(3, "amdgpu", &[(Some("edge"), 45000)], &[]);
        t.cpu(0, 3600000, 4650000, 0, None).cpu(1, 4200000, 4650000, 1, None);
        let s = read(&t.0, None).unwrap();
        assert_eq!(s.cpu_temp, Some(64.5));
        assert_eq!(s.cpu_from.as_deref(), Some("k10temp Tdie"));
        assert_eq!(s.core_temp, Some(66.0));
        assert_eq!(names(&s.zones), vec![("nvme", 38.9), ("nct6798", 41.0), ("amdgpu", 45.0)]);
        assert_eq!(names(&s.fans), vec![("nct6798", 1210.0), ("nct6798 2", 0.0), ("nct6798 3", 860.0)]);
        assert_eq!(s.cpu_mhz, Some(3900.0));
        assert_eq!((s.throttles, s.throttled, s.battery), (None, None, None));
    }

    #[test]
    fn an_amd_box_without_tdie_falls_back_to_tctl() {
        let t = Tree::new("amd-tctl");
        t.chip(0, "k10temp", &[(Some("Tctl"), 55250)], &[]);
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.cpu_from.as_deref(), s.core_temp), (Some(55.3), Some("k10temp Tctl"), None));
    }

    #[test]
    fn a_raspberry_pi_reads_cpu_thermal_and_skips_its_twin_zone() {
        let t = Tree::new("pi");
        t.chip(0, "cpu_thermal", &[(None, 52582)], &[]).chip(1, "rp1_adc", &[(None, 46000)], &[]).zone(0, "cpu-thermal", 52582);
        t.put("devices/system/cpu/cpu0/cpufreq/scaling_cur_freq", "1500000").put("devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq", "2400000");
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.cpu_from.as_deref()), (Some(52.6), Some("cpu_thermal")));
        assert_eq!(names(&s.zones), vec![("rp1_adc", 46.0)]);
        assert_eq!((s.cpu_mhz, s.cpu_mhz_max), (Some(1500.0), Some(2400.0)));
        assert!(s.fans.is_empty() && s.battery.is_none() && s.throttles.is_none());
    }

    #[test]
    fn a_board_with_only_thermal_zones_falls_back_to_the_soc_zone() {
        let t = Tree::new("soc");
        t.zone(0, "soc-thermal", 47000).zone(1, "gpu-thermal", 45000);
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.cpu_from.as_deref()), (Some(47.0), Some("soc-thermal")));
        assert_eq!(names(&s.zones), vec![("gpu-thermal", 45.0)]);
    }

    #[test]
    fn without_a_cpu_chip_the_package_zone_then_acpitz_stand_in() {
        let t = Tree::new("pkg");
        t.zone(0, "acpitz", 40000).zone(1, "x86_pkg_temp", 58000);
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.cpu_from.as_deref()), (Some(58.0), Some("x86_pkg_temp")));
        assert_eq!(names(&s.zones), vec![("acpitz", 40.0)]);

        let t = Tree::new("acpi");
        t.zone(0, "acpitz", 40000);
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.cpu_from.as_deref()), (Some(40.0), Some("acpitz")));
        assert!(s.zones.is_empty());
    }

    #[test]
    fn a_vm_with_nothing_sends_no_block() {
        let t = Tree::new("vm");
        t.put("devices/system/cpu/cpu0/topology/core_id", "0").put("class/power_supply/.keep", "").put("class/thermal/cooling_device0/type", "Processor");
        assert_eq!(read(&t.0, None), None);
        assert_eq!(read(Path::new("/nonexistent-sys"), None), None);
    }

    #[test]
    fn unreadable_and_absurd_readings_are_left_out() {
        let t = Tree::new("odd");
        t.chip(0, "coretemp", &[(Some("Package id 0"), 61000), (Some("Core 0"), -273000), (Some("Core 1"), 255000)], &[])
            .put("class/hwmon/hwmon1/name", "iwlwifi_1")
            .put("class/hwmon/hwmon1/temp1_input", "")
            .put("class/hwmon/hwmon2/name", "acer")
            .put("class/hwmon/hwmon2/fan1_input", "65535000")
            .put("class/power_supply/BAT1/type", "Battery")
            .put("class/power_supply/BAT1/status", "Unknown")
            .put("class/power_supply/BAT1/current_now", "-1500000")
            .put("class/power_supply/BAT1/voltage_now", "12000000");
        let s = read(&t.0, None).unwrap();
        assert_eq!((s.cpu_temp, s.core_temp), (Some(61.0), None));
        assert!(s.zones.is_empty() && s.fans.is_empty());
        assert_eq!(s.battery, Some(Battery { pct: None, status: None, watts: Some(18.0), ac: None }));
    }

    #[test]
    fn hwmon_order_is_numeric_and_the_block_round_trips() {
        let t = Tree::new("order");
        t.chip(10, "nvme", &[(None, 40000)], &[]).chip(2, "acpitz", &[(None, 30000)], &[]).chip(3, "coretemp", &[(Some("Package id 0"), 50000)], &[]);
        let s = read(&t.0, None).unwrap();
        assert_eq!(names(&s.zones), vec![("acpitz", 30.0), ("nvme", 40.0)]);
        let back: Sensors = serde_json::from_value(serde_json::to_value(&s).unwrap()).unwrap();
        assert_eq!(back, s);
        assert_eq!(serde_json::to_value(Sensors { cpu_temp: Some(50.0), ..Default::default() }).unwrap(), serde_json::json!({ "cpu_temp": 50.0 }));
    }
}
