use std::sync::OnceLock;

use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};

use super::{css, data_uri, face_hash, rgb_of, BG, BOW, CLOTHES, HAIR, OUTLINE, SKIN, WHITE};

const BURY_MAP: &str = include_str!("bury-map.txt");
const N: usize = 256;
const STRIPE: f64 = 14.0;
const STICKER: f64 = 3.0;
const STAMPS: usize = 16;

pub(crate) struct Mulberry(u32);

impl Mulberry {
    pub(crate) fn new(seed: u32) -> Self {
        Self(seed)
    }

    pub(crate) fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4294967296.0
    }

    fn pal(&mut self) -> [usize; 4] {
        let mut pal = [0; 4];
        for slot in &mut pal {
            *slot = (self.next() * 16.0) as usize;
        }
        pal
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Bury {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) flip: bool,
    pub(crate) pal: [usize; 4],
    z: f64,
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

pub(crate) fn layout(w: f64, h: f64, seed: &str) -> (f64, Vec<Bury>) {
    let mut rnd = Mulberry::new(face_hash(&format!("banner:{seed}")));
    let size = js_round(128.0 * (h / 112.0));
    let n = js_round(w * 112.0 / h / 110.0).max(3.0) as usize;
    let slot = w / n as f64;
    let mut items: Vec<Bury> = (0..n)
        .map(|i| {
            let x = i as f64 * slot + (slot - size) / 2.0 + (rnd.next() - 0.5) * slot * 0.35;
            let y = h - size * (0.72 + rnd.next() * 0.42);
            let flip = rnd.next() < 0.5;
            let pal = rnd.pal();
            Bury { x, y, flip, pal, z: rnd.next() }
        })
        .collect();
    items.sort_by(|a, b| a.z.total_cmp(&b.z));
    (size, items)
}

pub(crate) fn mark_pal(seed: &str) -> [usize; 4] {
    Mulberry::new(face_hash(&format!("icon:{seed}"))).pal()
}

fn outside() -> &'static [bool] {
    static OUTSIDE: OnceLock<Vec<bool>> = OnceLock::new();
    OUTSIDE.get_or_init(|| {
        let map = BURY_MAP.as_bytes();
        let mut mask = vec![false; N * N];
        let mut stack: Vec<usize> = (0..N).flat_map(|i| [i, (N - 1) * N + i, i * N, i * N + N - 1]).collect();
        while let Some(p) = stack.pop() {
            if mask[p] || map.get(p) != Some(&b'6') {
                continue;
            }
            mask[p] = true;
            let (x, y) = (p % N, p / N);
            if x > 0 {
                stack.push(p - 1);
            }
            if x < N - 1 {
                stack.push(p + 1);
            }
            if y > 0 {
                stack.push(p - N);
            }
            if y < N - 1 {
                stack.push(p + N);
            }
        }
        mask
    })
}

pub(crate) fn sprite(pal: [usize; 4]) -> Vec<[u8; 4]> {
    let colors = [rgb_of(OUTLINE), rgb_of(SKIN[pal[0]]), rgb_of(HAIR[pal[1]]), rgb_of(WHITE), rgb_of(BOW), rgb_of(CLOTHES[pal[2]]), rgb_of(BG[pal[3]])];
    let cut = outside();
    BURY_MAP
        .bytes()
        .take(N * N)
        .enumerate()
        .map(|(i, region)| {
            let [r, g, b] = region.checked_sub(b'0').and_then(|n| colors.get(n as usize)).copied().unwrap_or([0, 0, 0]);
            [r, g, b, if cut[i] { 0 } else { 255 }]
        })
        .collect()
}

fn stamps(o: f64) -> Vec<(i64, i64)> {
    (0..STAMPS)
        .map(|a| {
            let ang = (a as f64 / STAMPS as f64) * std::f64::consts::TAU;
            (js_round(ang.cos() * o) as i64, js_round(ang.sin() * o) as i64)
        })
        .collect()
}

fn draw(img: &mut RgbaImage, src: &[[u8; 4]], x: f64, y: f64, size: f64, flip: bool, sticker: Option<[u8; 3]>) {
    let d = js_round(size);
    if d <= 0.0 {
        return;
    }
    let left = js_round(x + size / 2.0) - d / 2.0;
    let top = js_round(y + size / 2.0) - d / 2.0;
    let o = if sticker.is_some() { js_round(STICKER) as i64 } else { 0 };
    let (iw, ih) = (i64::from(img.width()), i64::from(img.height()));
    let x0 = (left.floor() as i64 - o).max(0);
    let y0 = (top.floor() as i64 - o).max(0);
    let x1 = ((left + d).ceil() as i64 + o).min(iw);
    let y1 = ((top + d).ceil() as i64 + o).min(ih);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let (bw, bh) = ((x1 - x0) as usize, (y1 - y0) as usize);
    let scale = N as f64 / d;
    let texel = |px: i64, py: i64| -> Option<[u8; 4]> {
        let (rx, ry) = (px as f64 + 0.5 - left, py as f64 + 0.5 - top);
        if rx < 0.0 || ry < 0.0 || rx >= d || ry >= d {
            return None;
        }
        let u = ((rx * scale) as usize).min(N - 1);
        let v = ((ry * scale) as usize).min(N - 1);
        let p = src[v * N + if flip { N - 1 - u } else { u }];
        (p[3] > 0).then_some(p)
    };
    let body: Vec<Option<[u8; 4]>> = (0..bh).flat_map(|j| (0..bw).map(move |i| (i, j))).map(|(i, j)| texel(x0 + i as i64, y0 + j as i64)).collect();
    if let Some([r, g, b]) = sticker {
        let offsets = stamps(o as f64);
        for j in 0..bh as i64 {
            for i in 0..bw as i64 {
                let hit = offsets.iter().any(|&(dx, dy)| {
                    let (si, sj) = (i - dx, j - dy);
                    si >= 0 && sj >= 0 && si < bw as i64 && sj < bh as i64 && body[sj as usize * bw + si as usize].is_some()
                });
                if hit {
                    img.put_pixel((x0 + i) as u32, (y0 + j) as u32, Rgba([r, g, b, 255]));
                }
            }
        }
    }
    for (k, p) in body.iter().enumerate() {
        if let Some(p) = p {
            img.put_pixel((x0 + (k % bw) as i64) as u32, (y0 + (k / bw) as i64) as u32, Rgba(*p));
        }
    }
}

pub(crate) fn shade(rgb: [u8; 3], f: f64) -> [u8; 3] {
    rgb.map(|v| {
        let v = f64::from(v);
        js_round(if f < 0.0 { v * (1.0 + f) } else { v + (255.0 - v) * f }).clamp(0.0, 255.0) as u8
    })
}

pub(crate) fn hue(rgb: [u8; 3]) -> f64 {
    let [r, g, b] = rgb.map(|v| f64::from(v) / 255.0);
    let (mx, mn) = (r.max(g).max(b), r.min(g).min(b));
    if mx == mn {
        return 0.0;
    }
    let d = mx - mn;
    let turn = if mx == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if mx == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    turn * 60.0
}

pub(crate) fn pastel(rgb: [u8; 3]) -> [u8; 3] {
    let (h, s, l) = ((hue(rgb) + 180.0) % 360.0, 0.7, 0.8);
    let c = (1.0 - (2.0 * l - 1.0_f64).abs()) * s;
    let hp = h / 60.0;
    let x = c * (1.0 - (hp % 2.0 - 1.0).abs());
    let (r, g, b) = match hp as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    let m = l - c / 2.0;
    [r, g, b].map(|v| js_round((v + m) * 255.0).clamp(0.0, 255.0) as u8)
}

pub(crate) fn banner_layer(w: u32, h: u32, color: [u8; 3], seed: &str) -> RgbaImage {
    let mut img = RgbaImage::new(w, h);
    let (size, items) = layout(f64::from(w), f64::from(h), seed);
    for it in items {
        draw(&mut img, &sprite(it.pal), it.x, it.y, size, it.flip, Some(color));
    }
    img
}

pub(crate) fn banner(w: u32, h: u32, color: [u8; 3], seed: &str) -> String {
    let (fw, fh) = (f64::from(w), f64::from(h));
    let mut stripes = String::new();
    let mut x = -fh;
    while x < fw + fh {
        stripes.push_str(&format!("M{x} {fh}L{} 0L{} 0L{} {fh}Z", x + fh, x + fh + STRIPE, x + STRIPE));
        x += STRIPE * 2.0;
    }
    let layer = data_uri(&DynamicImage::ImageRgba8(banner_layer(w, h, color, seed)), ImageFormat::Png)
        .map(|uri| format!("<image x=\"0\" y=\"0\" width=\"{w}\" height=\"{h}\" image-rendering=\"optimizeSpeed\" xlink:href=\"{uri}\"/>"))
        .unwrap_or_default();
    format!(
        "<rect width=\"{w}\" height=\"{h}\" fill=\"{fill}\"/><path d=\"{stripes}\" fill=\"{stripe}\"/>{layer}",
        fill = css(color),
        stripe = css(shade(color, -0.14)),
    )
}

pub(crate) fn wall(w: u32, h: u32, size: f64, outline: [u8; 3], seed: &str) -> RgbaImage {
    let mut img = RgbaImage::new(w, h);
    let mut rnd = Mulberry::new(face_hash(&format!("wall:{seed}")));
    let step = size * 0.8;
    let (cols, rows) = ((f64::from(w) / step).ceil() as usize + 1, (f64::from(h) / step).ceil() as usize + 1);
    let mut items = Vec::with_capacity(cols * rows);
    for row in 0..rows {
        for col in 0..cols {
            let shift = if row % 2 == 1 { step / 2.0 } else { 0.0 };
            let x = col as f64 * step + shift - size * 0.35 + (rnd.next() - 0.5) * step * 0.3;
            let y = row as f64 * step - size * 0.3 + (rnd.next() - 0.5) * step * 0.3;
            let flip = rnd.next() < 0.5;
            let pal = rnd.pal();
            items.push(Bury { x, y, flip, pal, z: rnd.next() });
        }
    }
    items.sort_by(|a, b| a.z.total_cmp(&b.z));
    for it in items {
        draw(&mut img, &sprite(it.pal), it.x, it.y, size, it.flip, Some(outline));
    }
    img
}

pub(crate) fn mark(side: u32, color: [u8; 3], seed: &str) -> RgbaImage {
    let [r, g, b] = pastel(color);
    let mut img = RgbaImage::from_pixel(side, side, Rgba([r, g, b, 255]));
    let s = f64::from(side);
    draw(&mut img, &sprite(mark_pal(seed)), -s * 0.6, -s * 0.62, s * 2.0, false, None);
    img
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_banner_layout_matches_the_frontend_for_a_fixed_seed() {
        let (size, items) = layout(1200.0, 340.0, "t4t");
        assert_eq!(size, 389.0);
        let want: [(f64, f64, bool, [usize; 4]); 4] = [
            (854.2146463664249, 35.0413699562568, true, [7, 10, 8, 15]),
            (527.3049652141053, -24.942288178284628, true, [5, 5, 0, 13]),
            (282.727468455676, 13.354508422631795, true, [2, 6, 10, 11]),
            (-46.28056735196151, -23.972818188020028, true, [11, 14, 0, 3]),
        ];
        assert_eq!(items.len(), want.len());
        for (it, (x, y, flip, pal)) in items.iter().zip(want) {
            assert!((it.x - x).abs() < 1e-9, "{} vs {x}", it.x);
            assert!((it.y - y).abs() < 1e-9, "{} vs {y}", it.y);
            assert_eq!((it.flip, it.pal), (flip, pal));
        }
        assert_eq!(layout(1200.0, 340.0, "t4t"), (size, items));
        assert_ne!(layout(1200.0, 340.0, "cats").1, layout(1200.0, 340.0, "t4t").1);
        assert_eq!(layout(200.0, 112.0, "x").1.len(), 3);
        assert_eq!(layout(488.0, 112.0, "t4t").1.len(), 4);
        assert_eq!(mark_pal("t4t"), [14, 7, 15, 14]);
    }

    #[test]
    fn the_seed_hashes_and_colors_match_the_frontend() {
        assert_eq!(face_hash("banner:t4t"), 2025647233);
        assert_eq!(face_hash("icon:t4t"), 3242991614);
        assert_eq!(shade(rgb_of("#5865f2"), -0.14), [76, 87, 208]);
        assert_eq!(pastel(rgb_of("#ff0000")), [168, 240, 240]);
    }

    #[test]
    fn the_cutout_clears_only_the_outside_background() {
        let px = sprite([0, 1, 2, 3]);
        assert_eq!(px.len(), N * N);
        assert_eq!(px[0][3], 0);
        for (p, region) in px.iter().zip(BURY_MAP.bytes()) {
            if region != b'6' {
                assert_eq!(p[3], 255);
            }
        }
        assert!(px.iter().any(|p| p[3] == 255));
    }

    #[test]
    fn the_banner_is_deterministic_and_outlined_in_the_group_color() {
        let color = rgb_of("#5865f2");
        let a = banner_layer(1200, 340, color, "t4t");
        assert_eq!(a, banner_layer(1200, 340, color, "t4t"));
        assert_ne!(a, banner_layer(1200, 340, color, "cats"));
        assert!(a.pixels().any(|p| p.0 == [color[0], color[1], color[2], 255]));
        assert!(a.pixels().any(|p| p.0[3] == 0));
        let svg = banner(1200, 340, color, "t4t");
        assert!(svg.starts_with("<rect width=\"1200\" height=\"340\" fill=\"#5865f2\"/><path d=\"M-340 340L0 0L14 0L-326 340Z"));
        assert!(svg.contains("fill=\"#4c57d0\"/>"));
        assert!(svg.contains("image-rendering=\"optimizeSpeed\" xlink:href=\"data:image/png;base64,"));
    }

    #[test]
    fn the_default_image_is_a_close_face_on_the_complementary_pastel() {
        let img = mark(236, rgb_of("#ff0000"), "t4t");
        assert_eq!(img.dimensions(), (236, 236));
        assert_eq!(img, mark(236, rgb_of("#ff0000"), "t4t"));
        assert!(img.pixels().all(|p| p.0[3] == 255));
        assert!(img.pixels().any(|p| p.0 != [168, 240, 240, 255]));
    }

    #[test]
    fn the_wall_fills_the_card_and_holds_still() {
        let a = wall(600, 300, 120.0, [0x0f, 0x11, 0x15], "nodentity");
        assert_eq!(a, wall(600, 300, 120.0, [0x0f, 0x11, 0x15], "nodentity"));
        assert_ne!(a, wall(600, 300, 120.0, [0x0f, 0x11, 0x15], "other"));
        let covered = a.pixels().filter(|p| p.0[3] == 255).count();
        assert!(covered * 10 > (600 * 300) * 8, "{covered}");
    }
}
