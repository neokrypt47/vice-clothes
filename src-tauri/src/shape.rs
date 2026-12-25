//! The shapes of garments for the turning preview, small enough to send to the page.

use std::collections::{BTreeMap, HashMap};

use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

type V3 = [f64; 3];
type V2 = [f64; 2];

/// All parts of a model in one: points with their directions and places on the first two sheets, and triangles.
#[derive(Default)]
struct Mesh {
    points: Vec<V3>,
    normals: Vec<V3>,
    sheets: [Vec<V2>; 2],
    faces: Vec<[usize; 3]>,
}

/// Reads a .glb.
fn mesh(file: &[u8]) -> Result<Mesh> {
    let word = |at: usize| file.get(at..at + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize).context("Unexpected model");
    let length = word(12)?;
    let head: Value = serde_json::from_slice(file.get(20..20 + length).context("Unexpected model")?)?;
    let data = file.get(20 + length + 8..).context("Unexpected model")?;
    let read = |accessor: &Value| -> Result<(usize, Vec<f64>)> {
        let index = |v: &Value| v.as_u64().map(|n| n as usize);
        let a = &head["accessors"][index(accessor).context("Unexpected model")?];
        let view = &head["bufferViews"][index(&a["bufferView"]).context("Unexpected model")?];
        let parts = match a["type"].as_str() { Some("SCALAR") => 1, Some("VEC2") => 2, Some("VEC3") => 3, Some("VEC4") => 4, _ => anyhow::bail!("Unexpected model") };
        let kind = a["componentType"].as_u64().unwrap_or(0);
        let size = match kind { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => anyhow::bail!("Unexpected model") };
        let start = index(&view["byteOffset"]).unwrap_or(0) + index(&a["byteOffset"]).unwrap_or(0);
        let stride = index(&view["byteStride"]).unwrap_or(size * parts);
        let normal = a["normalized"] == true;
        let count = index(&a["count"]).context("Unexpected model")?;
        let mut out = Vec::with_capacity((count * parts).min(1 << 24));
        for i in 0..count {
            for k in 0..parts {
                let at = start + i * stride + k * size;
                let b = data.get(at..at + size).context("Unexpected model")?;
                let (n, most) = match kind {
                    5120 => (f64::from(b[0] as i8), 127.0),
                    5121 => (f64::from(b[0]), 255.0),
                    5122 => (f64::from(i16::from_le_bytes([b[0], b[1]])), 32767.0),
                    5123 => (f64::from(u16::from_le_bytes([b[0], b[1]])), 65535.0),
                    5125 => (f64::from(u32::from_le_bytes(b.try_into()?)), 1.0),
                    _ => (f64::from(f32::from_le_bytes(b.try_into()?)), 1.0),
                };
                out.push(if normal { n / most } else { n });
            }
        }
        Ok((parts, out))
    };
    let mut mesh = Mesh::default();
    for part in head["meshes"][0]["primitives"].as_array().context("Unexpected model")? {
        let (own, first) = (&part["attributes"], mesh.points.len());
        let list = |name: &str, want: usize| -> Result<Vec<f64>> {
            let (parts, numbers) = read(&own[name])?;
            ensure!(parts == want, "Unexpected model");
            Ok(numbers)
        };
        mesh.points.extend_from_slice(list("POSITION", 3)?.as_chunks().0);
        mesh.normals.extend_from_slice(list("NORMAL", 3)?.as_chunks().0);
        let sheets: Vec<Vec<f64>> = (0..4).map(|k| format!("TEXCOORD_{k}")).filter(|n| !own[n.as_str()].is_null()).map(|n| list(&n, 2)).collect::<Result<_>>()?;
        for (k, sheet) in mesh.sheets.iter_mut().enumerate() {
            sheet.extend_from_slice(sheets.get(k).or(sheets.last()).context("Unexpected model")?.as_chunks().0);
        }
        let faces: Vec<usize> = read(&part["indices"])?.1.into_iter().map(|n| n as usize + first).collect();
        mesh.faces.extend_from_slice(faces.as_chunks().0);
    }
    let count = mesh.points.len();
    ensure!(mesh.normals.len() == count && mesh.sheets.iter().all(|s| s.len() == count)
        && mesh.faces.iter().flatten().all(|&i| i < count), "Unexpected model");
    Ok(mesh)
}

fn pack<T, const N: usize>(numbers: impl IntoIterator<Item = T>, bytes: impl Fn(T) -> [u8; N]) -> String {
    STANDARD.encode(numbers.into_iter().flat_map(bytes).collect::<Vec<u8>>())
}

/// Points that differ in nothing are one. Sorted, and with the new number of each old one.
fn join<const N: usize>(points: Vec<[i64; N]>) -> Result<(Vec<[i64; N]>, Vec<u16>)> {
    let mut numbers: BTreeMap<[i64; N], u16> = points.iter().map(|p| (*p, 0)).collect();
    ensure!(numbers.len() < 65536 && numbers.keys().flatten().all(|n| (-32768..32768).contains(n)), "This model is too large.");
    for (i, number) in numbers.values_mut().enumerate() {
        *number = i as u16;
    }
    let places = points.iter().map(|p| numbers[p]).collect();
    Ok((numbers.into_keys().collect(), places))
}

/// The whole number for a place, as precise as the page needs it.
fn place(n: f64) -> i64 {
    (n * 10000.0).round_ties_even() as i64
}

fn on_sheet(n: f64) -> i64 {
    (n * 16384.0).round_ties_even() as i64
}

/// Whether a triangle is on the sheet. The inside of a garment is not, and has no prints.
fn printed(sheet: &[V2], face: &[usize; 3]) -> bool {
    face.iter().flat_map(|&i| sheet[i]).all(|n| (-0.001..=1.001).contains(&n))
}

/// A garment's shape. `chest`: also with the places on the second sheet, for prints seen straight on.
pub fn worn(file: &[u8], chest: bool) -> Result<Value> {
    let mesh = mesh(file)?;
    let near = |n: f64| on_sheet(n.clamp(-1.9, 1.9));
    let points = (0..mesh.points.len()).map(|i| {
        let (p, [a, b]) = (mesh.points[i], [mesh.sheets[0][i], mesh.sheets[1][i]]);
        let second = |n: f64| if chest { near(n) } else { 0 };
        [place(p[0]), place(p[1]), place(p[2]), near(a[0]), near(a[1]), second(b[0]), second(b[1])]
    }).collect();
    let (points, numbers) = join(points)?;
    let (mut faces, mut part) = (vec![], vec![]);
    for face in &mesh.faces {
        let new = face.map(|i| numbers[i]);
        if new[0] != new[1] && new[1] != new[2] && new[0] != new[2] {
            faces.extend(new);
            part.push(if printed(&mesh.sheets[0], face) { 0u8 } else { 255 });
        }
    }
    let short = |n: i64| (n as i16).to_le_bytes();
    let mut shape = json!({
        "points": pack(points.iter().flat_map(|p| p[..5].to_vec()), short), "faces": pack(faces, u16::to_le_bytes), "part": STANDARD.encode(part), "parts": [],
    });
    if chest {
        shape["chest"] = json!(pack(points.iter().flat_map(|p| p[5..].to_vec()), short));
    }
    Ok(shape)
}

/// A part of a shirt that lies flat on the sheet.
pub struct Part {
    pub name: &'static str,
    /// From the sheet to meters of cloth: x = 0 * u + 1 * v + 2, y = 3 * u + 4 * v + 5.
    pub flat: [f64; 6],
    pub area: [f64; 4],
}

pub fn rounded<const N: usize>(numbers: [f64; N]) -> [f64; N] {
    numbers.map(|n| (n * 1e5).round_ties_even() / 1e5 + 0.0)
}

fn sub(a: V3, b: V3) -> V3 {
    std::array::from_fn(|k| a[k] - b[k])
}

/// The plane that is nearest to these points: how each direction changes along u and v.
fn plane(sheet: &[V2], points: &[V3]) -> [V3; 2] {
    let n = sheet.len() as f64;
    let mid: V2 = std::array::from_fn(|k| sheet.iter().map(|s| s[k]).sum::<f64>() / n);
    let centre: V3 = std::array::from_fn(|k| points.iter().map(|p| p[k]).sum::<f64>() / n);
    let (mut uu, mut uv, mut vv, mut up, mut vp) = (0.0, 0.0, 0.0, [0.0; 3], [0.0; 3]);
    for (s, p) in sheet.iter().zip(points) {
        let (u, v) = (s[0] - mid[0], s[1] - mid[1]);
        (uu, uv, vv) = (uu + u * u, uv + u * v, vv + v * v);
        for k in 0..3 {
            up[k] += u * (p[k] - centre[k]);
            vp[k] += v * (p[k] - centre[k]);
        }
    }
    let d = uu * vv - uv * uv;
    [std::array::from_fn(|k| (up[k] * vv - vp[k] * uv) / d), std::array::from_fn(|k| (vp[k] * uu - up[k] * uv) / d)]
}

/// The cut pieces: triangles that touch on the sheet are one. The one with the most triangles comes first.
fn pieces(mesh: &Mesh) -> Vec<Vec<usize>> {
    let sheet = &mesh.sheets[0];
    let mut keys = HashMap::new();
    let thousandths = |n: f64| (n * 1000.0).round_ties_even() as i64;
    let ids: Vec<usize> = (0..mesh.points.len()).map(|i| {
        let (s, p) = (sheet[i], mesh.points[i]);
        let next = keys.len();
        *keys.entry([s[0], s[1], p[0], p[1], p[2]].map(thousandths)).or_insert(next)
    }).collect();
    let mut above: Vec<usize> = (0..keys.len()).collect();
    fn top(above: &mut [usize], mut n: usize) -> usize {
        while above[n] != n {
            above[n] = above[above[n]];
            n = above[n];
        }
        n
    }
    let keep: Vec<bool> = mesh.faces.iter().map(|f| printed(sheet, f)).collect();
    for (face, _) in mesh.faces.iter().zip(&keep).filter(|(_, keep)| **keep) {
        for (a, b) in [(0, 1), (1, 2)] {
            let (a, b) = (top(&mut above, ids[face[a]]), top(&mut above, ids[face[b]]));
            above[a] = b;
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, face) in mesh.faces.iter().enumerate().filter(|(i, _)| keep[*i]) {
        groups.entry(top(&mut above, ids[face[0]])).or_default().push(i);
    }
    let mut groups: Vec<_> = groups.into_values().collect();
    groups.sort_by_key(|g| std::cmp::Reverse(g.len()));
    groups
}

/// A shirt with its parts, for prints that go all over it.
pub fn shirt(file: &[u8]) -> Result<(Value, Vec<Part>)> {
    let mesh = mesh(file)?;
    let sheet = &mesh.sheets[0];
    let groups = pieces(&mesh);
    let mut part = vec![255u8; mesh.faces.len()];
    let mut parts = vec![];
    for group in groups.iter().take(6) {
        let mut own: Vec<usize> = group.iter().flat_map(|&f| mesh.faces[f]).collect();
        own.sort_unstable();
        own.dedup();
        let (on, points): (Vec<V2>, Vec<V3>) = own.iter().map(|&i| (sheet[i], mesh.points[i])).unzip();
        let mean = |of: &dyn Fn(usize) -> f64| own.iter().map(|&i| of(i)).sum::<f64>() / own.len() as f64;
        let least = |of: &dyn Fn(&V2) -> f64| on.iter().map(of).fold(f64::INFINITY, f64::min);
        let (low, high) = ([least(&|s| s[0]), least(&|s| s[1])], [-least(&|s| -s[0]), -least(&|s| -s[1])]);
        // Meters of cloth for one length of the sheet.
        let (mut cloth, mut flat) = (0.0, 0.0);
        for &f in group {
            let [a, b, c] = mesh.faces[f];
            let (e, g) = (sub(mesh.points[b], mesh.points[a]), sub(mesh.points[c], mesh.points[a]));
            cloth += [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]].iter().map(|n| n * n).sum::<f64>().sqrt();
            let (a, b, c) = (sheet[a], sheet[b], sheet[c]);
            flat += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs();
        }
        let k = (cloth / flat).sqrt();
        let [along, down] = plane(&on, &points);
        let (left, right) = points.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, r), p| (l.min(p[0]), r.max(p[0])));
        let (name, flat) = if left < -0.05 && right > 0.05 {
            let name = if group.len() <= 300 { "collar" } else if mean(&|i| mesh.normals[i][2]) > 0.0 { "front" } else { "back" };
            let ahead = mean(&|i| mesh.points[i][2]) > 0.0 || name == "front";
            let way = if name == "collar" || (along[0] > 0.0) == ahead { 1.0 } else { -1.0 };
            let middle = if name == "collar" { collar_middle(&on, &points) } else { (low[0] + high[0]) / 2.0 };
            let top = on.iter().filter(|s| (s[0] - middle).abs() < 0.03).map(|s| s[1]).fold(f64::INFINITY, f64::min);
            (name, [k * way, 0.0, -middle * k * way, 0.0, k, -top * k])
        } else {
            let name = if mean(&|i| mesh.points[i][0]) > 0.0 { "left" } else { "right" }; // the wearer's
            // Seen from outside with the arm down: right is the front on the right arm, the back on the left one.
            let way = if (down[2] > 0.0) == (name == "right") { 1.0 } else { -1.0 };
            let first = on.iter().copied().reduce(|a, b| if b[0] < a[0] { b } else { a }).unwrap_or_default();
            (name, [0.0, k * way, -first[1] * k * way, k, 0.0, -low[0] * k])
        };
        for &f in group {
            part[f] = parts.len() as u8;
        }
        parts.push(Part { name, flat: rounded(flat), area: rounded([low[0], low[1], high[0], high[1]]) });
    }
    let mut shape = worn_shape(&mesh, &part)?;
    shape["parts"] = parts.iter().map(|p| json!({"name": p.name, "flat": p.flat, "box": p.area})).collect();
    Ok((shape, parts))
}

/// The model for the page, with the part of each triangle.
fn worn_shape(mesh: &Mesh, part: &[u8]) -> Result<Value> {
    let (points, numbers) = join((0..mesh.points.len()).map(|i| {
        let (p, s) = (mesh.points[i], mesh.sheets[0][i].map(|n| n.clamp(-1.9, 1.9)));
        [place(p[0]), place(p[1]), place(p[2]), on_sheet(s[0]), on_sheet(s[1])]
    }).collect())?;
    let faces = mesh.faces.iter().flatten().map(|&i| numbers[i]);
    Ok(json!({
        "points": pack(points.iter().flatten().copied(), |n: i64| (n as i16).to_le_bytes()), "faces": pack(faces, u16::to_le_bytes), "part": STANDARD.encode(part),
    }))
}

/// Where on the sheet the middle of the collar is.
fn collar_middle(sheet: &[V2], points: &[V3]) -> f64 {
    let mut all: Vec<(f64, f64)> = points.iter().zip(sheet).map(|(p, s)| (p[0], s[0])).collect();
    all.sort_by(|a, b| a.0.total_cmp(&b.0));
    let next = all.partition_point(|p| p.0 <= 0.0).clamp(1, all.len() - 1);
    let ((x, a), (y, b)) = (all[next - 1], all[next]);
    if y > x { a + (b - a) * (-x / (y - x)) } else { a }
}

// ---- any garment ----

/// A place for pictures: the middle of a piece in meters of cloth, and the side of the square around it.
pub struct Spot {
    pub label: &'static str,
    pub part: usize,
    pub middle: V2,
    pub side: f64,
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn scaled(a: V3, by: f64) -> V3 {
    a.map(|n| n * by)
}

fn added(a: V3, b: V3) -> V3 {
    std::array::from_fn(|k| a[k] + b[k])
}

/// A triangle in space and on the sheet.
struct Face {
    middle: V3,
    /// Points away from the cloth, as long as the triangle is large.
    normal: V3,
    size: f64,
    /// How the place in space changes along the sheet. None: it is a line there.
    along: Option<[V3; 2]>,
    on: V2,
    flat: f64,
}

fn face(mesh: &Mesh, index: usize) -> Face {
    let own = mesh.faces[index];
    let [a, b, c] = own.map(|i| mesh.points[i]);
    let [p, q, r] = own.map(|i| mesh.sheets[0][i]);
    let (e, g) = (sub(b, a), sub(c, a));
    let mut normal = scaled(cross(e, g), 0.5);
    if own.iter().map(|&i| dot(normal, mesh.normals[i])).sum::<f64>() < 0.0 {
        normal = scaled(normal, -1.0);
    }
    let (u1, v1, u2, v2) = (q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]);
    let d = u1 * v2 - u2 * v1;
    Face {
        middle: scaled(added(added(a, b), c), 1.0 / 3.0), normal, size: dot(normal, normal).sqrt(),
        along: (d.abs() > 1e-9).then(|| [
            scaled(sub(scaled(e, v2), scaled(g, v1)), 1.0 / d),
            scaled(sub(scaled(g, u1), scaled(e, u2)), 1.0 / d),
        ]),
        on: std::array::from_fn(|k| (p[k] + q[k] + r[k]) / 3.0), flat: d.abs() / 2.0,
    }
}

/// The sheet repeats. The second of two halves that share a print often lies next to the sheet, and is moved on it here.
fn folded(mut mesh: Mesh) -> Mesh {
    let mut moved: HashMap<(usize, [i64; 2]), usize> = HashMap::new();
    for i in 0..mesh.faces.len() {
        let own = mesh.faces[i].map(|p| mesh.sheets[0][p]);
        let low: V2 = std::array::from_fn(|k| own.iter().map(|s| s[k]).fold(f64::INFINITY, f64::min));
        let high: V2 = std::array::from_fn(|k| own.iter().map(|s| s[k]).fold(f64::NEG_INFINITY, f64::max));
        let by = low.map(|n| (n + 0.001).floor());
        let flat = ((own[1][0] - own[0][0]) * (own[2][1] - own[0][1]) - (own[1][1] - own[0][1]) * (own[2][0] - own[0][0])).abs();
        // The inside of a garment is one point there, and stays off the sheet.
        if by == [0.0; 2] || flat < 1e-9 || (0..2).any(|k| high[k] - by[k] > 1.001) { continue }
        mesh.faces[i] = mesh.faces[i].map(|p| *moved.entry((p, by.map(|n| n as i64))).or_insert_with(|| {
            mesh.points.push(mesh.points[p]);
            mesh.normals.push(mesh.normals[p]);
            let on = mesh.sheets[0][p];
            mesh.sheets[0].push([on[0] - by[0], on[1] - by[1]]);
            let second = mesh.sheets[1][p];
            mesh.sheets[1].push(second);
            mesh.points.len() - 1
        }));
    }
    mesh
}

const GRID: usize = 128;

/// Which squares of a grid over the sheet a piece is on.
fn squares(mesh: &Mesh, group: &[usize]) -> Vec<bool> {
    let mut on = vec![false; GRID * GRID];
    for &f in group {
        let [a, b, c] = mesh.faces[f].map(|i| mesh.sheets[0][i].map(|n| n * GRID as f64));
        let side = |p: V2, q: V2, x: f64, y: f64| (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
        let reach = |k: usize| {
            let (low, high) = (a[k].min(b[k]).min(c[k]), a[k].max(b[k]).max(c[k]));
            low.max(0.0) as usize..=(high.max(0.0) as usize).min(GRID - 1)
        };
        for y in reach(1) {
            for x in reach(0) {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let [i, j, k] = [side(a, b, px, py), side(b, c, px, py), side(c, a, px, py)];
                on[y * GRID + x] |= (i >= 0.0 && j >= 0.0 && k >= 0.0) || (i <= 0.0 && j <= 0.0 && k <= 0.0);
            }
        }
    }
    on
}

/// The best turn (and mirroring) for this, all lengths kept. Straight, if it nearly is.
fn turned([[a, b], [c, d]]: [[f64; 2]; 2]) -> [[f64; 2]; 2] {
    let (same, other) = ([(a + d) / 2.0, (c - b) / 2.0], [(a - d) / 2.0, (b + c) / 2.0]);
    let plain = same[0].hypot(same[1]) >= other[0].hypot(other[1]);
    let [x, y] = if plain { same } else { other };
    let (mut angle, quarter) = (y.atan2(x), std::f64::consts::FRAC_PI_2);
    let near = (angle / quarter).round() * quarter;
    if (angle - near).abs() < 0.3 { angle = near }
    let (sin, cos) = angle.sin_cos();
    if plain { [[cos, -sin], [sin, cos]] } else { [[cos, sin], [sin, -cos]] }
}

/// Where a garment is worn, besides the body.
#[derive(Clone, Copy, PartialEq)]
pub enum On { Arms, Legs, Head, Feet, Other }

/// Any garment with its parts, and the places on it that are large enough for pictures.
pub fn cut(file: &[u8], on_what: On) -> Result<(Value, Vec<Part>, Vec<Spot>)> {
    struct Piece {
        faces: Vec<Face>,
        squares: Vec<bool>,
        size: f64,
        /// More than 0: it is seen from outside. A lining is not.
        out: f64,
        /// The other side of the garment shows the same print.
        twin: bool,
    }
    let (sleeves, legs) = (on_what == On::Arms, on_what == On::Legs);
    let mesh = folded(mesh(file)?);
    let sheet = &mesh.sheets[0];
    let reach = mesh.points.iter().map(|p| p[0].abs()).fold(0.0, f64::max);
    let centre = {
        let (low, high) = mesh.points.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(l, h), p| (l.min(p[2]), h.max(p[2])));
        (low + high) / 2.0
    };
    let (feet, foot) = (on_what == On::Feet, mesh.points.iter().map(|p| p[0].abs()).sum::<f64>() / mesh.points.len() as f64);
    // What lies on one spot of the sheet is not there to be seen, or has no room for a print.
    let mut all: Vec<(Vec<usize>, Piece)> = pieces(&mesh).into_iter().filter_map(|group| {
        let mut faces: Vec<Face> = group.iter().map(|&f| face(&mesh, f)).collect();
        // Both halves of the garment in one piece, on the same place of the sheet. The left one decides.
        let on = squares(&mesh, &group);
        let (left, right): (Vec<_>, Vec<_>) = group.iter().zip(&faces).partition(|(_, f)| f.middle[0] > 0.0);
        let [left, right] = [left, right].map(|half| squares(&mesh, &half.into_iter().map(|(&f, _)| f).collect::<Vec<_>>()));
        let count = |s: &[bool]| s.iter().filter(|on| **on).count();
        let both = left.iter().zip(&right).filter(|(a, b)| **a && **b).count();
        let twin = on_what == On::Head && both * 10 > count(&left).max(count(&right)) * 7;
        if twin { faces.retain(|f| f.middle[0] > 0.0) }
        let (size, flat) = (faces.iter().map(|f| f.size).sum::<f64>(), faces.iter().map(|f| f.flat).sum::<f64>());
        if flat < 2e-4 || size < 1e-5 { return None }
        let middle = scaled(faces.iter().fold([0.0; 3], |sum, f| added(sum, scaled(f.middle, f.size))), 1.0 / size);
        let from = if sleeves && middle[0].abs() > reach * 0.5 { middle } else { [if feet { foot * middle[0].signum() } else { 0.0 }, middle[1], centre] };
        let out = faces.iter().map(|f| {
            let away = sub(f.middle, from);
            dot(f.normal, away) / dot(away, away).sqrt().max(1e-6)
        }).sum::<f64>() / size;
        Some((group.clone(), Piece { faces, squares: on, size, out, twin }))
    }).collect();
    let total: f64 = all.iter().map(|(_, p)| p.size).sum();
    ensure!(total > 0.0, "This garment has no room for prints.");
    all.sort_by(|a, b| b.1.size.total_cmp(&a.1.size));
    // Two pieces on the same place of the sheet show the same print. They are one part, as the outer one needs it.
    let mut kept: Vec<(Vec<usize>, Piece)> = vec![];
    for (group, piece) in all {
        let count = |s: &[bool]| s.iter().filter(|on| **on).count().max(1);
        let twin = kept.iter_mut().find(|(_, k)| {
            let both = k.squares.iter().zip(&piece.squares).filter(|(a, b)| **a && **b).count();
            both * 2 > count(&k.squares).min(count(&piece.squares))
        });
        match twin {
            Some((faces, own)) => {
                faces.extend(group);
                own.twin |= piece.out > 0.0 && own.out > 0.0 && piece.size > own.size * 0.5;
                if piece.out > own.out + 0.3 && piece.size > own.size * 0.4 {
                    let squares = own.squares.iter().zip(&piece.squares).map(|(a, b)| *a || *b).collect();
                    *own = Piece { squares, twin: own.twin, ..piece };
                }
            }
            None => kept.push((group, piece)),
        }
    }
    kept.retain(|(_, p)| p.size > total * 0.012);
    kept.truncate(16);

    let (mut part, mut parts, mut spots): (Vec<u8>, Vec<Part>, Vec<(f64, Spot)>) = (vec![255; mesh.faces.len()], vec![], vec![]);
    let mut pair = false;
    for (i, _) in mesh.faces.iter().enumerate().filter(|(_, f)| printed(sheet, f)) {
        part[i] = 254; // Too small to have a pattern of its own, but a print is there.
    }
    let top = kept.iter().flat_map(|(_, p)| &p.faces).map(|f| f.middle[1]).fold(f64::NEG_INFINITY, f64::max);
    for (group, piece) in &kept {
        let faces = &piece.faces;
        let mean = |of: &dyn Fn(&Face) -> f64| faces.iter().map(|f| of(f) * f.size).sum::<f64>() / piece.size;
        let middle: V3 = std::array::from_fn(|k| mean(&|f| f.middle[k]));
        let (near, far) = faces.iter().fold((f64::INFINITY, 0.0f64), |(l, h), f| (l.min(f.middle[0].abs()), h.max(f.middle[0].abs())));
        let sleeve = sleeves && middle[0].abs() > reach * 0.5 && near > reach * 0.2 && piece.size > total * 0.03;
        let normal = scaled(faces.iter().fold([0.0; 3], |sum, f| added(sum, f.normal)), 1.0 / piece.size);
        let facing = dot(normal, normal).sqrt();
        // Down is to the floor, along the arm, or on what lies flat to the front.
        let down = if sleeve {
            let end = |keep: &dyn Fn(f64) -> bool| {
                let some: Vec<V3> = faces.iter().map(|f| f.middle).filter(|m| keep((m[0].abs() - near) / (far - near).max(1e-6))).collect();
                scaled(some.iter().fold([0.0; 3], |sum, m| added(sum, *m)), 1.0 / some.len().max(1) as f64)
            };
            let way = sub(end(&|n| n > 0.8), end(&|n| n < 0.2));
            scaled(way, 1.0 / dot(way, way).sqrt().max(1e-6))
        } else if normal[1].abs() > 0.8 { [0.0, 0.0, 1.0] } else { [0.0, -1.0, 0.0] };
        let up = scaled(down, -1.0);
        let mut change = [[0.0; 2]; 2];
        for f in faces {
            let (Some(along), right) = (f.along, cross(up, f.normal)) else { continue };
            for k in 0..2 {
                change[0][k] += dot(right, along[k]);
                change[1][k] += dot(down, along[k]) * f.size;
            }
        }
        let turn = turned(change);
        let k = (piece.size / faces.iter().map(|f| f.flat).sum::<f64>()).sqrt();
        let on = |s: V2| [k * (turn[0][0] * s[0] + turn[0][1] * s[1]), k * (turn[1][0] * s[0] + turn[1][1] * s[1])];
        // Where 0 is: in the middle of the body from side to side, and at the top.
        let round = facing < 0.35;
        let place = |keep: &dyn Fn(&Face) -> bool| {
            let some: Vec<&Face> = faces.iter().filter(|f| keep(f)).collect();
            let size = some.iter().map(|f| f.size).sum::<f64>();
            (size > 0.0).then(|| on(std::array::from_fn(|k| some.iter().map(|f| f.on[k] * f.size).sum::<f64>() / size)))
        };
        let own = place(&|_| true).context("Unexpected model")?;
        let left = if sleeve {
            place(&|f| f.normal[1] > f.size * 0.8).unwrap_or(own)[0]
        } else if round {
            place(&|f| f.normal[2] > f.size * 0.8 && f.middle[0].abs() < 0.04).unwrap_or(own)[0]
        } else {
            let right = cross(up, normal);
            own[0] - dot(right, middle) / dot(right, right).sqrt().max(1e-6)
        };
        let points: Vec<V2> = group.iter().flat_map(|&f| mesh.faces[f]).map(|i| sheet[i]).collect();
        let edge = |of: &dyn Fn(V2) -> f64| points.iter().map(|&p| of(p)).fold(f64::INFINITY, f64::min);
        let above = if sleeve { edge(&|p| on(p)[1]) } else if down[1] < 0.0 { own[1] - (top - middle[1]) } else { own[1] - middle[2] };
        let flat = rounded([k * turn[0][0], k * turn[0][1], -left, k * turn[1][0], k * turn[1][1], -above]);
        let laid = |s: V2| [flat[0] * s[0] + flat[1] * s[1] + flat[2], flat[3] * s[0] + flat[4] * s[1] + flat[5]];

        let (ahead, wearers_left) = (normal[2] > 0.0, middle[0] > 0.0);
        // On both sides of the body, or only on one.
        let whole = (0.2..0.8).contains(&(faces.iter().filter(|f| f.middle[0] > 0.0).map(|f| f.size).sum::<f64>() / piece.size));
        let name = match () {
            _ if sleeve => if wearers_left { "left" } else { "right" },
            _ if !sleeves || round || !whole || piece.size < total * 0.08 => "other",
            _ => if ahead { "front" } else { "back" },
        };
        let name = if parts.iter().any(|p: &Part| p.name == name) { "other" } else { name };
        let index = parts.len();
        for &f in group {
            part[f] = index as u8;
        }
        parts.push(Part { name, flat, area: rounded([edge(&|p| p[0]), edge(&|p| p[1]), -edge(&|p| -p[0]), -edge(&|p| -p[1])]) });

        if piece.size < total * if feet { 0.03 } else { 0.055 } || piece.out < 0.0 { continue }
        pair |= piece.twin;
        let mut spot = |label: &'static str, keep: &dyn Fn(&Face) -> bool| {
            let mut some: Vec<(V2, f64)> = faces.iter().filter(|f| keep(f)).map(|f| (laid(f.on), f.size)).collect();
            let all: f64 = some.iter().map(|s| s.1).sum();
            // On cloth that goes around, some of it may be at the other end of the sheet. Only what is together counts.
            some.sort_by(|a, b| a.0[0].total_cmp(&b.0[0]));
            let (mut runs, mut last): (Vec<Vec<(V2, f64)>>, f64) = (vec![], f64::NEG_INFINITY);
            for one in some {
                if one.0[0] - last > 0.03 { runs.push(vec![]) }
                last = one.0[0];
                runs.last_mut().unwrap().push(one);
            }
            let large = |run: &Vec<(V2, f64)>| run.iter().map(|s| s.1).sum::<f64>();
            let Some(some) = runs.into_iter().max_by(|a, b| large(a).total_cmp(&large(b))) else { return };
            let size = large(&some);
            if size < all * 0.65 { return } // A seam goes through its middle.
            // Without the last few percent: a fold that looks this way may be far from the rest.
            let ends = |k: usize| {
                let mut all: Vec<(f64, f64)> = some.iter().map(|(p, size)| (p[k], *size)).collect();
                all.sort_by(|a, b| a.0.total_cmp(&b.0));
                let mut sum = 0.0;
                let inner: Vec<f64> = all.iter().filter(|(_, own)| { sum += own; sum > size * 0.03 && sum < size * 0.97 }).map(|a| a.0).collect();
                Some((*inner.first()?, *inner.last()?))
            };
            if let (Some((left, right)), Some((top, bottom))) = (ends(0), ends(1)) {
                let side = (right - left).max(bottom - top) * 1.12;
                // The middle of the body has to be in the middle, else a seam goes through there.
                let inner: Vec<f64> = faces.iter().filter(|f| keep(f) && f.middle[0].abs() < 0.02).map(|f| laid(f.on)[0]).collect();
                let off = inner.iter().map(|x| (x - (left + right) / 2.0).abs()).sum::<f64>() / inner.len().max(1) as f64;
                if round && whole && off > side * 0.25 { return }
                spots.push((size, Spot { label, part: index, middle: [(left + right) / 2.0, (top + bottom) / 2.0], side }));
            }
        };
        if sleeve {
            spot(if wearers_left { "Left sleeve" } else { "Right sleeve" }, &|_| true);
        } else if on_what == On::Head && piece.twin {
            spot("Sides", &|_| true);
        } else if feet {
            let out = normal[0] * middle[0].signum();
            if normal[1] < facing * -0.6 || round { continue }
            spot(match () {
                _ if out > facing * 0.7 => "Outer side",
                _ if out < facing * -0.7 => "Inner side",
                _ if normal[2] < facing * -0.6 => "Heel",
                _ => "Front",
            }, &|_| true);
        } else if round {
            if legs && whole { continue } // the waistband
            // A band on one wrist has a front too.
            let [front, back] = match (whole || !(sleeves || legs), legs, wearers_left) {
                (true, ..) => ["Front", "Back"],
                (_, true, true) => ["Left leg, front", "Left leg, back"],
                (_, true, false) => ["Right leg, front", "Right leg, back"],
                (_, _, true) => ["Left front", "Left back"],
                (_, _, false) => ["Right front", "Right back"],
            };
            spot(front, &|f| f.normal[2] > f.size * 0.4);
            spot(back, &|f| f.normal[2] < f.size * -0.4);
        } else if normal[1].abs() > facing * 0.85 {
            if normal[1] > 0.0 { spot(if on_what == On::Head { "Brim" } else { "Top" }, &|_| true) }
        } else if normal[2].abs() < facing * 0.4 {
            spot(if normal[0] > 0.0 { "Left side" } else { "Right side" }, &|_| true);
        } else {
            spot(match (whole, legs, ahead, wearers_left) {
                (true, _, true, _) => "Front",
                (true, _, false, _) => "Back",
                (_, true, true, true) => "Left leg, front",
                (_, true, true, false) => "Right leg, front",
                (_, true, false, true) => "Left leg, back",
                (_, true, false, false) => "Right leg, back",
                (_, _, true, true) => "Left front",
                (_, _, true, false) => "Right front",
                (_, _, false, true) => "Left back",
                (_, _, false, false) => "Right back",
            }, &|_| true);
        }
    }
    // One place of each name, the largest.
    spots.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut found: Vec<Spot> = vec![];
    for (_, spot) in spots {
        if !found.iter().any(|s| s.label == spot.label) { found.push(spot) }
    }
    const ORDER: [&str; 20] = ["Outer side", "Inner side", "Front", "Heel", "Sides", "Right front", "Left front", "Back", "Right back", "Left back", "Right sleeve", "Left sleeve",
        "Right leg, front", "Left leg, front", "Right leg, back", "Left leg, back", "Right side", "Left side", "Top", "Brim"];
    found.sort_by_key(|s| ORDER.iter().position(|o| *o == s.label));

    let mut shape = worn_shape(&mesh, &part)?;
    shape["parts"] = parts.iter().map(|p| json!({"name": p.name, "flat": p.flat, "box": p.area})).collect();
    if pair { shape["pair"] = json!(true) }
    Ok((shape, parts, found))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_nearly_straight_is_straight() {
        let near = |a: [[f64; 2]; 2], b: [[f64; 2]; 2]| a.iter().flatten().zip(b.iter().flatten()).all(|(a, b)| (a - b).abs() < 1e-9);
        assert!(near(turned([[3.0, 0.2], [-0.1, 2.0]]), [[1.0, 0.0], [0.0, 1.0]]));
        assert!(near(turned([[0.1, -2.0], [2.0, 0.0]]), [[0.0, -1.0], [1.0, 0.0]]));
        assert!(near(turned([[-2.0, 0.0], [0.1, 2.0]]), [[-1.0, 0.0], [0.0, 1.0]]), "mirrored");
        let slanted = turned([[1.0, -1.0], [1.0, 1.0]]);
        assert!((slanted[0][0] - 0.5f64.sqrt()).abs() < 1e-9);
    }

    #[test]
    fn a_half_beside_the_sheet_is_moved_on_it() {
        let points = vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        let on = |by: f64| [[0.2 + by, 0.2], [0.8 + by, 0.2], [0.2 + by, 0.8]];
        let sheet: Vec<V2> = [on(1.0), on(0.0), [[-0.5, -0.5]; 3], on(0.5)].concat();
        let mesh = folded(Mesh {
            points: points.repeat(4), normals: vec![[0.0, 0.0, 1.0]; 12], sheets: [sheet.clone(), sheet],
            faces: (0..4).map(|i| [i * 3, i * 3 + 1, i * 3 + 2]).collect(),
        });
        let place = |f: usize| mesh.faces[f].map(|i| mesh.sheets[0][i]);
        assert_eq!(place(0).map(|p| p.map(|n| (n * 10.0).round())), on(0.0).map(|p| p.map(|n| (n * 10.0).round())));
        assert_eq!(place(1), on(0.0));
        assert_eq!(place(2), [[-0.5, -0.5]; 3], "the inside stays");
        assert_eq!(place(3), on(0.5), "one that goes over the edge stays");
    }
}
