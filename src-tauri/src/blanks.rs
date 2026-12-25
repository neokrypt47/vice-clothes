//! The blanks: a plain garment of each type, with a print setup that covers all of it.

use std::{collections::HashMap, path::Path};

use anyhow::Result;
use serde_json::{Value, json};

use crate::{catalog::{ALL_OVER, Area, Color, Garment, Item, Reader, all, hex}, shape};

struct Blank {
    kind: &'static str,
    /// For the names of its items. Pieces are saved with them, so it stays as it is.
    id: &'static str,
    name: &'static str,
    /// Of him and of her, by the number of the file. 0: there is none.
    models: [u64; 2],
}

const fn blank(kind: &'static str, id: &'static str, name: &'static str, him: u64, her: u64) -> Blank {
    Blank { kind, id, name, models: [him, her] }
}

/// In the order of the list. The T-shirt is `plain_shirt` in the catalog.
const BLANKS: [Blank; 22] = [
    blank("Bras & bikini tops", "bra", "Blank sports bra", 0, 0xA9EA_D7F1_FCBF_635C),
    blank("Caps & hats", "cap", "Blank cap", 0xA7B6_4C49_936C_8180, 0x0DB0_283C_3175_15D2),
    blank("Caps & hats", "bucket", "Blank bucket hat", 0x12B3_C102_37D3_BC3A, 0x68B4_6E21_29F0_25CD),
    blank("Dresses & bodysuits", "dress", "Blank dress", 0, 0xD3C6_4224_23A8_8EF7),
    blank("Dresses & bodysuits", "bodysuit", "Blank bodysuit", 0, 0xD879_EF15_1F14_49D4),
    blank("Glasses & jewelry", "wristband", "Blank wristband", 0x0CEB_06B4_5A24_09EA, 0x25B9_1E88_5CA5_5AF4),
    blank("Hoodies & sweatshirts", "hoodie", "Blank hoodie", 0x73E4_C7CB_D96A_FC91, 0xD76C_224E_B592_A2B9),
    blank("Hoodies & sweatshirts", "sweatshirt", "Blank sweatshirt", 0x106E_2AF9_06F8_EC1A, 0xE1A6_38E1_683E_4314),
    blank("Jackets", "bomber", "Blank bomber jacket", 0xCEEC_C225_8814_3DA3, 0xAF5B_19E6_4AAE_CADA),
    blank("Jerseys", "sleeveless", "Blank jersey", 0xB938_119D_0CD8_787F, 0x0ACE_A6D6_3CFB_C389),
    blank("Jerseys", "jersey", "Blank short sleeve jersey", 0xF67C_CEFD_5C0A_6EEC, 0x3B50_49C6_3ABE_9272),
    blank("Masks", "ski-mask", "Blank ski mask", 0x79DC_5AC8_0866_D7DE, 0x2B18_73A8_4EB7_53DC),
    blank("Pants & shorts", "pants", "Blank track pants", 0x41FD_0CFA_BA12_14BE, 0x4D0C_782F_CD4B_6EC6),
    blank("Pants & shorts", "shorts", "Blank shorts", 0x8C2E_C5C0_370B_2D34, 0x970B_57E4_64B0_18F9),
    blank("Shirts", "button-up", "Blank button-up shirt", 0xAAFE_D243_ECCC_DAB8, 0x1B4B_5CC8_D060_7584),
    blank("Shoes", "high-tops", "Blank high tops", 0x6E19_6144_9B1D_07ED, 0x61A6_7B81_78EA_B0CF),
    blank("Swimwear", "swim-shorts", "Blank swim shorts", 0x9C90_6647_0F36_EDE8, 0),
    blank("Swimwear", "swimsuit", "Blank swimsuit", 0, 0xF82A_92F6_BBC7_4F33),
    blank("Tank tops", "tank", "Blank tank top", 0x2727_3D60_3731_60DA, 0x9FF4_DAF0_1A0C_0CA7),
    blank("Tops", "long-sleeve", "Blank long sleeve top", 0x1716_B4B1_6442_D392, 0x2DA0_5506_7528_B2CC),
    // Behind the first ones, for those who want it longer.
    blank("Dresses & bodysuits", "long-dress", "Blank long dress", 0, 0xB5EC_EB08_B215_3DA5),
    blank("Pants & shorts", "short-pants", "Blank cropped track pants", 0, 0xEB5C_5DF6_6C86_ABCA),
];

const LIGHT: u32 = 190;
const DARK: u32 = 70;

type Shape = (Value, Vec<shape::Part>, Vec<shape::Spot>);

/// The garments to start from with nothing on them. One that this game does not have is left out.
pub fn make(reader: &Reader, work: &Path, garments: &[Garment], models: &HashMap<u64, String>, at_once: usize) -> Result<Vec<Garment>> {
    let jobs = BLANKS.iter().flat_map(|blank| blank.models.map(|number| (blank, number))).map(|(blank, number)| {
        Box::new(move || Ok(shape(reader, work, models, blank, number).inspect_err(|_e| {
            #[cfg(test)]
            println!("{}: {_e:#}", blank.name);
        }).ok().flatten())) as Box<dyn FnOnce() -> Result<Option<Shape>> + Send + '_>
    }).collect();
    let mut shapes = all(jobs, at_once)?.into_iter();
    Ok(BLANKS.iter().filter_map(|blank| one(garments, blank, [shapes.next()?, shapes.next()?])).collect())
}

fn shape(reader: &Reader, work: &Path, models: &HashMap<u64, String>, blank: &Blank, number: u64) -> Result<Option<Shape>> {
    let Some(path) = models.get(&number) else { return Ok(None) };
    let on = match (blank.kind, blank.id) {
        (_, "sleeveless") => shape::On::Other,
        ("Hoodies & sweatshirts" | "Jackets" | "Jerseys" | "Shirts" | "Tops", _) => shape::On::Arms,
        ("Pants & shorts", _) | (_, "swim-shorts") => shape::On::Legs,
        ("Caps & hats", _) => shape::On::Head,
        ("Shoes", _) => shape::On::Feet,
        _ => shape::On::Other,
    };
    shape::cut(&reader.convert(path, work)?, on).map(Some)
}

fn one(garments: &[Garment], blank: &Blank, shapes: [Option<Shape>; 2]) -> Option<Garment> {
    // What he and she have both. Their pictures are the same.
    let labels: Vec<&'static str> = {
        let of = |who: usize| shapes[who].as_ref().map(|s| s.2.iter().map(|s| s.label).collect::<Vec<_>>());
        match (of(0), of(1)) {
            (Some(him), Some(her)) => him.into_iter().filter(|l| her.contains(l)).collect(),
            (Some(one), None) | (None, Some(one)) => one,
            _ => return None,
        }
    };
    if labels.is_empty() { return None }

    let bright = |c: &Color| u32::from_str_radix(c.rgb.get(1..).unwrap_or(""), 16).map_or(0, |n| ((n >> 16) + (n >> 8 & 255) + (n & 255)) / 3);
    let gray = |c: &Color| {
        let n = u32::from_str_radix(c.rgb.get(1..).unwrap_or(""), 16).unwrap_or(0);
        let all = [n >> 16, n >> 8 & 255, n & 255];
        all.iter().max().unwrap_or(&0) - all.iter().min().unwrap_or(&0)
    };
    // Its lining and trim are those of a plain garment of the game with this shape, a light one and a dark one.
    let find = |who: usize, light: bool| {
        let model = format!("{:016x}", blank.models[who]);
        garments.iter().filter(|g| g.kind == blank.kind).flat_map(|g| &g.colors)
            .filter_map(|c| Some((c, c.get(who).filter(|i| i.near.is_none() && i.model.as_deref() == Some(&model))?)))
            .min_by_key(|(c, i)| (if light { 255 - bright(c) } else { bright(c) } + gray(c) * 2, i.item.clone()))
    };
    let mut colors: Vec<Color> = vec![];
    for (name, id, light) in [("White", "white", true), ("Black", "black", false)] {
        let mut color = Color { name: name.into(), rgb: if light { "#f0f0f0" } else { "#242424" }.into(), m: None, f: None };
        let mut fits = true;
        for who in 0..2 {
            let Some((_, _, spots)) = &shapes[who] else { continue };
            let Some((theirs, own)) = find(who, light) else { return None };
            fits &= if light { bright(theirs) >= LIGHT } else { bright(theirs) <= DARK };
            let (parts, whole) = (&shapes[who].as_ref().unwrap().1, format!("whole-{}", blank.id));
            let mut areas = vec![Area { layers: vec![0], picture: whole, bounds: [0.0, 0.0, 1.0, 1.0], wide: true, name: None, part: None, place: None, at: None }];
            for (i, label) in labels.iter().enumerate() {
                let spot = spots.iter().find(|s| s.label == *label).unwrap();
                let ([a, b, c, d, e, f], [x, y], side) = (parts[spot.part].flat, spot.middle, spot.side);
                let place = shape::rounded([a / side, b / side, (c - x) / side + 0.5, d / side, e / side, (f - y) / side + 0.5]);
                areas.push(Area { layers: vec![i + 1], picture: String::new(), bounds: [0.3, 0.3, 0.7, 0.7], wide: false, name: Some(label),
                    part: Some(spot.part), place: Some(place), at: None });
            }
            *color.who(who) = Some(Item {
                item: format!("blank-{}-{id}-{}", blank.id, ["m", "f"][who]), record: Some(own.item.clone()), preset: own.preset.clone(), copy: Some(hex(ALL_OVER)),
                section: own.section.clone(), areas, near: None, model: None,
            });
        }
        // The light one is always there: it is the first in the list.
        if light || fits { colors.push(color) }
    }
    let [him, her] = shapes.map(|s| s.map(|s| s.0));
    let mut shape = json!({});
    for (who, own) in [("m", him), ("f", her)] {
        if let Some(own) = own { shape[who] = own }
    }
    Some(Garment { name: blank.name.into(), kind: blank.kind, colors, shape: Some(shape) })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Other models for a blank, to look at: `CLOTHES_TRY` is a list of kind:number in hex, written to `CLOTHES_TOOLS`/try.json.
    #[test]
    #[ignore = "needs the game"]
    fn try_models() {
        let var = |n: &str| std::path::PathBuf::from(std::env::var(n).unwrap());
        let (tools, game) = (var("CLOTHES_TOOLS"), var("CLOTHES_GAME"));
        let (program, exe) = (tools.join("vicerpf.exe"), crate::places::game_exe(&game).unwrap());
        let reader = Reader { program: &program, game: &game, exe };
        let models: HashMap<String, (String, bool)> = serde_json::from_slice(&std::fs::read(tools.join("models.json")).unwrap()).unwrap();
        let work = tempfile::tempdir().unwrap();
        let list = std::env::var("CLOTHES_TRY").unwrap();
        let found: Vec<Value> = std::thread::scope(|scope| list.split(',').map(|one| {
            let (reader, models, work) = (&reader, &models, work.path());
            scope.spawn(move || {
                let (kind, name) = one.split_once(':').unwrap();
                let on = match kind { "arms" => shape::On::Arms, "legs" => shape::On::Legs, "head" => shape::On::Head, "feet" => shape::On::Feet, _ => shape::On::Other };
                let own = work.join(name);
                std::fs::create_dir_all(&own).unwrap();
                let (shape, parts, spots) = shape::cut(&reader.convert(&models[name].0, &own).unwrap(), on).unwrap();
                let areas: Vec<Value> = std::iter::once(json!({})).chain(spots.iter().map(|s| {
                    let ([a, b, c, d, e, f], [x, y], side) = (parts[s.part].flat, s.middle, s.side);
                    json!({"name": s.label, "part": s.part, "place": [a / side, b / side, (c - x) / side + 0.5, d / side, e / side, (f - y) / side + 0.5]})
                })).collect();
                json!({"name": name, "type": kind, "shape": {"m": shape}, "colors": [{"name": "", "m": {"areas": areas}}]})
            })
        }).collect::<Vec<_>>().into_iter().map(|t| t.join().unwrap()).collect());
        std::fs::write(tools.join("try.json"), json!({"garments": found}).to_string()).unwrap();
    }
}
