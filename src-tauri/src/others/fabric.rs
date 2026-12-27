//! Clothing color overrides. A shop swatch can remain white even when the mod
//! has changed the dyes of the underlying material.
use super::{HashMap, Path, Reader, Result, catalog};

pub(super) const KEY: u64 = 0x4CEA_8065_9EF1_9FB7;
pub(super) const NAME: &str = "4cea80659ef19fb7.zmt";

#[derive(Default)]
pub(super) struct Changes {
    pub colors: HashMap<u32, String>,
    pub owner: Option<String>,
}

impl Changes {
    pub fn for_record(&self, record: &catalog::Record<'_>) -> Option<&String> {
        let key = catalog::number(catalog::value(record.text, "_0xE13EBAF8")?)?;
        self.colors.get(&key)
    }
}

// The material table has floats, colors and texture keys in separate arrays.
// Only the cloth channel contributes to the single-color preview. A changed
// collar or a new decal alone must not recolor the whole body.
fn bodies(xml: &str) -> HashMap<u32, Vec<u32>> {
    let mut result = HashMap::new();
    for row in xml.split("<Item key=\"").skip(1) {
        let Some(key) = row.get(..10).and_then(catalog::number) else { continue };
        let Some((_, colors)) = row.split_once("<_0xFC24D9C5 ") else { continue };
        let Some((colors, _)) = colors.split_once("</_0xFC24D9C5>") else { continue };
        let body: Vec<_> = colors.split("<Item ").skip(1).filter_map(|item| {
            let (item, _) = item.split_once("</Item>")?;
            if catalog::number(catalog::value(item, "_0xACEC22BE")?)? != 0xF574_261B { return None }
            let rgba = catalog::value(item, "_0xF4E53011")?.parse::<u32>().ok()?;
            Some(rgba & 0xffffff)
        }).collect();
        if !body.is_empty() { result.insert(key, body); }
    }
    result
}

fn changed(original: &HashMap<u32, Vec<u32>>, replacement: HashMap<u32, Vec<u32>>) -> Changes {
    let mut out = Changes::default();
    for (key, values) in replacement {
        if original.get(&key) == Some(&values) { continue }
        // Use the most common dye, preferring the first slot for a tie.
        let mut counts = HashMap::new();
        for &v in &values { *counts.entry(v).or_insert(0usize) += 1; }
        let Some(&v) = values.iter().rev().max_by_key(|v| counts[*v]) else { continue };
        out.colors.insert(key, format!("#{:02x}{:02x}{:02x}", v & 255, v >> 8 & 255, v >> 16 & 255));
    }
    out
}

pub(super) fn read(reader: &Reader, file: &Path, work: &Path) -> Result<Changes> {
    // ViceRPF expands this into a large XML. Keep one document in memory at
    // a time and retain only the changed colors in the normal other-mod cache.
    let read = |path: &Path| -> Result<_> {
        let bytes = reader.convert(&path.to_string_lossy(), work)?;
        let rows = bodies(std::str::from_utf8(&bytes)?);
        anyhow::ensure!(!rows.is_empty(), "No garment colors in the material table");
        Ok(rows)
    };
    let original = read(&reader.game.join("data.rpf").join(NAME))?;
    Ok(changed(&original, read(file)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_material_key_selects_the_fabric_not_the_collar_or_shop_swatch() {
        let xml = r#"<Item key="0x12345678"><_0xFC24D9C5 n="3">
            <Item type="color"><_0xACEC22BE>0x587B7F6D</_0xACEC22BE><_0xF4E53011>4280192229</_0xF4E53011></Item>
            <Item type="color"><_0xACEC22BE>0xF574261B</_0xACEC22BE><_0xF4E53011>4281408154</_0xF4E53011></Item>
            <Item type="color"><_0xACEC22BE>0xF574261B</_0xACEC22BE><_0xF4E53011>4281408154</_0xF4E53011></Item>
        </_0xFC24D9C5></Item>"#;
        let record = catalog::Record { text: "<_0xE13EBAF8>0x12345678</_0xE13EBAF8>", above: None };
        let old = bodies(&xml.replace("4281408154", "4294967295"));
        let now = changed(&old, bodies(xml));
        assert_eq!(now.for_record(&record).unwrap(), "#9a1a31");
        assert!(changed(&bodies(xml), bodies(&xml.replace("4280192229", "0"))).colors.is_empty());
        assert!(bodies("<Item key=\"0x12345678\"><_0xFC24D9C5 n=\"1\">").is_empty());
    }

    #[test]
    fn majority_and_first_slot_tie_break_are_deterministic() {
        let colors = changed(&HashMap::new(), HashMap::from([(1, vec![1, 2, 2]), (2, vec![3, 4]), (3, vec![0])]));
        assert_eq!(colors.colors[&1], "#020000");
        assert_eq!(colors.colors[&2], "#030000");
        assert_eq!(colors.colors[&3], "#000000");
    }
}
