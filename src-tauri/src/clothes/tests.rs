use super::*;

/// A combined installation with the editor's own generated tables still in
/// place. The fixture lists the expected print keys from the independent pack.
#[test]
#[ignore = "needs a clothing pack, the game and a catalog"]
fn named_mod_prints_with_our_own_layers() {
    let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
    let (root, game, tools) = (var("CLOTHES_ROOT"), var("CLOTHES_GAME"), var("CLOTHES_TOOLS"));
    let place = Place { root: root.clone(), stores: crate::game::textures(&game).unwrap(), exe: crate::places::game_exe(&game).unwrap(), game, tools, shelf: false, library: false, prepare: false, vise: "" };
    let expected = std::env::var("CLOTHES_EXPECTED_PRINTS").unwrap();
    let want: BTreeSet<_> = expected.split(',').collect();
    // Write only in an explicitly marked, disposable test copy. Simulate the
    // same automatic rematch that follows installation of an outside mod.
    let before = others::look(&place, &mine(&root).unwrap()).unwrap();
    if root.join(".vice-clothes-disposable-test").is_file() && stale(&root, &before).unwrap() {
        assert!(root.starts_with(var("CLOTHES_FIXTURE_DIR")));
        assert!(!root.join("vodka.exe").exists() && !root.join("larp.exe").exists());
        let taken: BTreeSet<_> = before.stores.iter().map(|s| s.0).collect();
        let list = fs::read_to_string(root.join(LIST)).unwrap();
        let digests = Owned::of(&root).unwrap();
        remove(&place, &[]).unwrap();
        assert_eq!(list.lines().collect::<BTreeSet<_>>(), fs::read_to_string(root.join(LIST)).unwrap().lines().collect::<BTreeSet<_>>());
        for (rel, hash) in digests.files.iter().filter(|(rel, _)| rel.ends_with(".dgtex")) {
            let data = fs::read(root.join(rel)).unwrap();
            let key = read_key(&data).unwrap();
            assert!(!taken.contains(&((key & 3) as usize)));
            println!("{rel}: {} (moved={})", texture_store(&data).unwrap(), sha(&data) != *hash);
        }
    }
    let mine = mine(&root).unwrap();
    let found = others::look(&place, &mine).unwrap();
    let matched: Vec<_> = found.mods.iter().flat_map(|m| m.pieces.iter().map(move |p| (&m.name, p)))
        .filter(|(_, p)| p.areas.iter().flat_map(|a| [&a.m, &a.f]).flatten().any(|name| want.contains(name.split('-').next().unwrap())))
        .collect();
    for (owner, p) in &matched { println!("{owner}: {} / {} {:?}", p.name, p.color, p.areas) }
    assert_eq!(matched.len(), want.len());
    let mut labels = BTreeSet::new();
    let wardrobe: serde_json::Value = serde_json::from_slice(&fs::read(place.tools.join("catalog.json")).unwrap()).unwrap();
    let mut models = BTreeSet::new();
    for (owner, piece) in &matched {
        assert!(labels.insert((owner, &piece.name, &piece.color)), "duplicate card for {}", piece.name);
        assert!(piece.areas.iter().any(|a| a.m.is_some()) ^ piece.areas.iter().any(|a| a.f.is_some()));
        let (g,c) = piece.garment.unwrap();
        let who = if piece.areas.iter().any(|a| a.m.is_some()) { "m" } else { "f" };
        let item = &wardrobe["garments"][g]["colors"][c][who];
        assert_eq!(item["areas"].as_array().unwrap().len(), piece.areas.len());
        let model = item["model"].as_str().unwrap();
        if models.insert(model) {
            let data = crate::catalog::model(&place.tools, &place.tools.join(crate::tools::VICERPF), &place.game, &place.exe, model).unwrap().unwrap();
            let shape: serde_json::Value = serde_json::from_str(&data).unwrap();
            assert!(!shape["points"].as_str().unwrap().is_empty());
        }
    }
    let mut keys = BTreeSet::new();
    let mut names = vec![];
    for (owner, p) in matched {
        assert_ne!(owner, "Another mod");
        assert!(p.garment.is_some());
        for area in &p.areas {
            for name in [&area.m, &area.f].into_iter().flatten() {
                let key = name.split('-').next().unwrap();
                if want.contains(key) {
                    keys.insert(key);
                    names.push(name.clone());
                }
            }
        }
    }
    assert_eq!(keys, want);
    for full in [false, true] {
        let images = others::pictures(&place, &mine, &names, full).unwrap();
        assert_eq!(images.len(), names.len());
        for (key, png) in names.iter().zip(images) {
            let png = png.unwrap_or_else(|| panic!("missing {key}"));
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
            if let Ok(out) = std::env::var("CLOTHES_PICTURES") {
                fs::write(Path::new(&out).join(format!("{key}-{full}.png")), png).unwrap();
            }
        }
    }
}

#[test]
fn a_replaced_store_changes_the_build_even_without_table_changes() {
    let mut found = others::Found::default();
    assert!(sums(&found).is_empty());
    found.stores.push((2, "replacement.ttpf".into()));
    assert_eq!(sums(&found), ["store:2"]);
    let mut head = [0u8; 512];
    head[..4].copy_from_slice(b"DGTX");
    head[176..178].copy_from_slice(&5u16.to_le_bytes());
    head[178..183].copy_from_slice(b"a/b/c");
    assert_eq!(texture_store(&head).unwrap(), r"a\b\c");
    head[176..178].copy_from_slice(&335u16.to_le_bytes());
    assert!(texture_store(&head).is_err());
}

#[test]
#[ignore = "requires a disposable copy with a conflicting mod"]
fn rebuild_conflicting_pieces_in_fixture() {
    let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
    let (root, game, tools) = (var("CLOTHES_ROOT"), var("CLOTHES_GAME"), var("CLOTHES_TOOLS"));
    assert_eq!(root.file_name().unwrap(), "clothes-repair-check");
    let place = Place { root: root.clone(), stores: crate::game::textures(&game).unwrap(), exe: crate::places::game_exe(&game).unwrap(), game, tools, shelf: false, library: false, prepare: false, vise: "" };
    let found = others::look(&place, &mine(&root).unwrap()).unwrap();
    assert!(found.stores.iter().any(|s| s.0 == 2));
    let before = Owned::of(&root).unwrap();
    let original = fs::read(root.join(LIST)).unwrap();
    let pictures: Vec<_> = before.files.keys().filter(|f| f.ends_with(".dgtex")).map(|f| (f, fs::read(root.join(f)).unwrap())).collect();
    assert!(!pictures.is_empty());
    let blocked = |bytes: &[u8]| texture_store(bytes).unwrap().ends_with("decorations_2_3.ttpf");
    assert!(pictures.iter().any(|(_, data)| blocked(data)));
    assert!(stale(&root, &found).unwrap());
    remove(&place, &[]).unwrap();
    let after = Owned::of(&root).unwrap();
    // The order follows the folders on disk. Compare every line including prices and IDs.
    let lines = |data: &[u8]| {
        let mut lines = std::str::from_utf8(data).unwrap().lines().map(str::to_owned).collect::<Vec<_>>();
        lines.sort();
        lines
    };
    assert_eq!(lines(&original), lines(&fs::read(root.join(LIST)).unwrap()));
    let mut keys = BTreeSet::new();
    for (rel, old) in pictures {
        let new = fs::read(root.join(rel)).unwrap();
        assert!(!blocked(&new));
        assert_eq!(&old[512..], &new[512..]);
        assert_eq!(sha(&new), after.files[rel]);
        if !blocked(&old) { assert_eq!(old, new); }
        let key = read_key(&new).unwrap();
        assert!(keys.insert(key));
        assert_eq!(key & 3, texture_store(&new).unwrap().split('_').nth(1).unwrap().parse::<u64>().unwrap());
    }
    let current = others::look(&place, &mine(&root).unwrap()).unwrap();
    assert!(!stale(&root, &current).unwrap());
    assert!(current.mods.iter().any(|m| m.pack.is_none() && !m.pieces.is_empty()));
}

const TABLE: &str = r#"<?xml version="1.0"?>
<root>
  <_0xAAAAAAAA n="2">
    <Item type="_0x40E79F52">
      <_0xACEC22BE>0x11111111</_0xACEC22BE>
      <_0xEF888D7E n="2">
        <Item type="_0x77F0121D">
          <_0x5ADAFF50 hex="1">1111111111111111222222222222222233333333333333334444444444444444aaaaaaaaaaaaaaaa</_0x5ADAFF50>
          <_0x0D23EE2D n="3">
            <Item>5</Item>
            <Item>6</Item>
            <Item>0</Item>
          </_0x0D23EE2D>
          <_0x4B621302 hex="1">00824000</_0x4B621302>
          <_0x8B424621>2, 0, 0, 0, 0, 4, 0, 0, -1, -2, 1, 0</_0x8B424621>
        </Item>
        <Item type="_0x77F0121D">
          <_0x5ADAFF50 hex="1">55555555555555550000000000000000000000000000000000000000000000000000000000000000</_0x5ADAFF50>
          <_0x0D23EE2D n="3">
            <Item>7</Item>
            <Item>0</Item>
            <Item>0</Item>
          </_0x0D23EE2D>
          <_0x4B621302 hex="1">00820000</_0x4B621302>
          <_0x8B424621>1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0</_0x8B424621>
        </Item>
      </_0xEF888D7E>
    </Item>
    <Item type="_0x40E79F52">
      <_0xACEC22BE>0x22222222</_0xACEC22BE>
    </Item>
  </_0xAAAAAAAA>
</root>
"#;

fn entry(base: &BaseItem, prints: BTreeMap<usize, Print>) -> Entry<'_> {
    Entry { item: 0xABCD_EF01, preset: 0xABCD_EF02, base, prints, tile: Some(0x0102_0304_0506_0708), tinted_tile: false }
}

fn base() -> BaseItem {
    BaseItem { item: "0x33333333".into(), record: None, preset: "0x11111111".into(), copy: None, section: "0x1".into(), areas: vec![] }
}

#[test]
fn numbers_are_the_games() {
    assert_eq!(joaat("blue_shirt_1_m"), 0x5389_1F45);
    assert_eq!(joaat("Blue_Shirt_1_F"), 0x13AC_1F84);
    // From VISE's own script.
    assert_eq!(name64("clothes_test0_1441"), 18436176182307470404);
    assert_eq!(name64("clothes_test1_7142"), 18438319499217192225);
    assert_eq!(key_text(0x67D5_4FDC_581F_DDDC), "dcdd1f58dc4fd567");
}

#[test]
fn a_print_is_copied_and_only_the_copy_changes() {
    let base = base();
    let mut table = Table::new(TABLE);
    edit_prints(&mut table, &entry(&base, BTreeMap::from([(0, Print { key: 0x0102_0304_0506_0708, size: 2.0, place: None })]))).unwrap();
    let out = table.finish().unwrap();
    assert!(out.contains("<_0xAAAAAAAA n=\"3\">") && out.contains("<_0xEF888D7E n=\"2\">"));
    let at = out.find("<Item new=\"1\" type=\"_0x40E79F52\">").unwrap();
    let end = at + out[at..].find("\n    </Item>").unwrap() + 12;
    // Without the copy the table is the game's.
    let line = out[..at].rfind('\n').unwrap();
    assert_eq!(format!("{}{}", &out[..line], &out[end..]).replace("n=\"3\">\n    <Item type=\"_0x40", "n=\"2\">\n    <Item type=\"_0x40"), TABLE);
    let copy = &out[at..end];
    assert!(copy.contains("<_0xACEC22BE>0xABCDEF02<"));
    assert!(copy.contains(&format!("0807060504030201{}4444444444444444aaaaaaaaaaaaaaaa", "0".repeat(32))));
    assert!(copy.contains(">00004000<"), "the stitching's flags go with it");
    assert!(copy.contains(">1, 0, 0, 0, 0, 2, 0, 0, -0.25, -0.75, 1, 0<"));
    assert!(!copy.contains("<Item>5</Item>") && copy.contains("<Item>7</Item>"), "the other print stays as it is");
    assert!(copy.contains(">00820000<"));
    // Twice as large around the same middle.
    let middle = |s: f64, t: f64| (0.5 - t) / s;
    assert_eq!((middle(2., -1.), middle(4., -2.)), (middle(1., -0.25), middle(2., -0.75)));
}

#[test]
fn an_all_over_shirt_has_a_layer_for_each_print() {
    const WHOLE: &str = r#"<?xml version="1.0"?>
<root>
  <_0xAAAAAAAA n="2">
    <Item type="_0x40E79F52">
      <_0xACEC22BE>0x11111111</_0xACEC22BE>
      <_0xB53667BE>0x9925C067</_0xB53667BE>
    </Item>
    <Item type="_0x40E79F52">
      <_0xACEC22BE>0x8BCCA7ED</_0xACEC22BE>
      <_0xB53667BE>0xB7174333</_0xB53667BE>
      <_0xE35ABB1B n="5">
        <Item>1024</Item>
        <Item>1024</Item>
        <Item>512</Item>
      </_0xE35ABB1B>
      <_0xEF888D7E n="1">
        <Item type="_0x77F0121D">
          <_0x5ADAFF50 hex="1">11111111111111110000000000000000000000000000000000000000000000000000000000000000</_0x5ADAFF50>
          <_0x0D23EE2D n="3">
            <Item>0</Item>
          </_0x0D23EE2D>
          <_0xC88B9E6D>0.81</_0xC88B9E6D>
          <_0x0D4DD331>0.987</_0x0D4DD331>
          <_0x8B424621>1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0</_0x8B424621>
        </Item>
      </_0xEF888D7E>
      <_0x10556F9F n="1">
        <Item type="_0xA646EDA0">
          <_0x38CCF160>0</_0x38CCF160>
        </Item>
      </_0x10556F9F>
    </Item>
  </_0xAAAAAAAA>
</root>
"#;
    let base = BaseItem { item: "whole-black-m".into(), record: Some("0x33333333".into()), copy: Some("0x8BCCA7ED".into()), ..base() };
    assert_eq!(base.record(), "0x33333333");
    let print = |key, place| Print { key, size: 1.0, place };
    let mut table = Table::new(WHOLE);
    // The back has no picture, so it is no layer.
    edit_prints(&mut table, &entry(&base, BTreeMap::from([(3, print(3, Some([0.0, 5.0, -0.5, 4.0, 0.0, 0.25]))), (0, print(1, None))]))).unwrap();
    let out = table.finish().unwrap();
    let own = &WHOLE[..WHOLE.find("\n  </_0xAAAAAAAA>").unwrap()];
    assert!(out.starts_with(&own.replacen("n=\"2\"", "n=\"3\"", 1)), "the game's own stays");
    let copy = &out[out.find("<Item new=\"1\"").unwrap()..];
    assert!(copy.contains("<_0xB53667BE>0x9925C067<") && !copy.contains("0xB7174333"), "it is for the type of its garment, not for a T-shirt");
    assert!(copy.contains("<_0xACEC22BE>0xABCDEF02<") && copy.contains("<_0xEF888D7E n=\"2\">") && copy.contains("<_0x10556F9F n=\"2\">") && copy.contains("<_0x38CCF160>0<") && copy.contains("<_0x38CCF160>1<"));
    assert_eq!((copy.matches(LAYER).count(), copy.matches("<Item>2048</Item>").count(), copy.matches("<Item>1024</Item>").count()), (2, 1, 1));
    let (whole, sleeve) = (copy.find(">0100000000000000").unwrap(), copy.find(">0300000000000000").unwrap());
    assert!(whole < sleeve, "the pattern is below the pictures");
    assert!(copy[..sleeve].contains(">1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0<") && copy[sleeve..].contains(">0, 4, 0, 0, 5, 0, 0, 0, -0.5, 0.25, 1, 0<"));
    assert!(!copy.contains("0.81") && !copy.contains("0.987"));
    assert_eq!(copy.matches("\n        </Item>\n").count(), 4, "each layer and its entry end in a line of their own");
    assert!(edit_prints(&mut Table::new(WHOLE), &entry(&base, BTreeMap::new())).is_err());
}

#[test]
fn copies_of_one_garment_stay_in_order() {
    let base = base();
    let mut table = Table::new(TABLE);
    for preset in [0xAAAA_0001, 0xAAAA_0002] {
        edit_prints(&mut table, &Entry { preset, ..entry(&base, BTreeMap::new()) }).unwrap();
    }
    let out = table.finish().unwrap();
    assert!(out.contains("<_0xAAAAAAAA n=\"4\">"));
    let at = |n: &str| out.find(n).unwrap();
    assert!(at("0x11111111") < at("0xAAAA0001") && at("0xAAAA0001") < at("0xAAAA0002") && at("0xAAAA0002") < at("0x22222222"));
    let mut table = Table::new(TABLE);
    assert!(edit_prints(&mut table, &Entry { preset: 0x2222_2222, ..entry(&base, BTreeMap::new()) }).is_err(), "a number the game has");
}

#[test]
fn clear_pixels_take_a_near_color() {
    let mut px = vec![0u8; SIDE * SIDE * 4];
    let at = |x: usize, y: usize| (y * SIDE + x) * 4;
    px[..4].copy_from_slice(&[11, 20, 30, 255]);
    let last = at(SIDE - 1, SIDE - 1);
    px[last..].copy_from_slice(&[90, 80, 70, 200]);
    px[at(9, 9)..at(9, 9) + 4].copy_from_slice(&[255, 0, 255, 3]); // Hardly there: not a color to go by.
    bleed(&mut px);
    assert_eq!(px[..8], [11, 20, 30, 255, 10, 20, 30, 0]);
    assert_eq!(px[last - 4..], [90, 80, 70, 0, 90, 80, 70, 200]);
    assert_eq!(px[at(9, 9)..at(9, 9) + 4], [10, 20, 30, 3]);
    // One color in each clear block, or the packed picture is not quite clear there.
    for (x, y) in [(4, 0), (508, 508), (512, 512), (516, 700), (1016, 1020)] {
        for i in 0..16 {
            let p = at(x + i % 4, y + i / 4);
            assert_eq!(px[p..p + 4], px[at(x, y)..at(x, y) + 4], "{x} {y} {i}");
        }
    }
}

#[test]
fn names_of_pieces_are_safe() {
    let id = new_id("  Müll & Co. #1 ../..", &[]);
    assert!(id.starts_with("m_ll_co_1_") && check_id(&id).is_ok(), "{id}");
    assert!(new_id("シャツ", &[]).starts_with("piece_"));
    for bad in ["", "..", "a/b", "A", "a b", "con"] {
        assert!(check_id(bad).is_err(), "{bad}");
    }
}

#[test]
fn a_failed_change_leaves_the_folder_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::write(root.join("a"), "old").unwrap();
    fs::create_dir(root.join("b")).unwrap(); // A folder in the way: the second file cannot be placed.
    fs::write(root.join("b/x"), "x").unwrap();
    let held = fs::File::open(root.join("a")).unwrap();
    drop(held);
    fs::create_dir_all(root.join("c.clothes-old/full")).unwrap();
    fs::write(root.join("c"), "stays").unwrap();
    let new = BTreeMap::from([("a".to_owned(), b"new".to_vec()), ("c".to_owned(), b"new".to_vec())]);
    assert!(commit(root, new, vec![]).is_err());
    assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "old");
    assert_eq!(fs::read_to_string(root.join("c")).unwrap(), "stays");
    assert!(!root.join("a.clothes-new").exists() && !root.join("c.clothes-new").exists());
    let new = BTreeMap::from([("a".to_owned(), b"new".to_vec()), ("d/e".to_owned(), b"1".to_vec())]);
    commit(root, new, vec!["c".to_owned(), "missing".to_owned()]).unwrap_err();
    fs::remove_dir_all(root.join("c.clothes-old")).unwrap();
    let new = BTreeMap::from([("a".to_owned(), b"new".to_vec()), ("d/e".to_owned(), b"1".to_vec())]);
    commit(root, new, vec!["c".to_owned(), "missing".to_owned()]).unwrap();
    assert_eq!(fs::read_to_string(root.join("a")).unwrap(), "new");
    assert!(root.join("d/e").is_file() && !root.join("c").exists() && !root.join("a.clothes-old").exists());
}

#[test]
fn vise_forgets_removed_pieces_only() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    assert_eq!(kept_list(root, b"").unwrap(), None);
    fs::create_dir_all(root.join(HOME)).unwrap();
    fs::write(root.join(LIST), "# x\nm 0000AAAA 1 1 1 1 1 A\nf BBBB 1 1 1 1 1 B\n").unwrap();
    fs::write(root.join(KEPT), "0000AAAA 1\r\nCCCC 2\r\nBBBB 1\r\n").unwrap();
    assert_eq!(kept_list(root, b"m AAAA 1\nf BBBB 1\n").unwrap(), None);
    assert_eq!(kept_list(root, b"# y\nf BBBB 1\n").unwrap().unwrap(), b"CCCC 2\r\nBBBB 1\r\n");
    assert_eq!(kept_list(root, b"").unwrap().unwrap(), b"CCCC 2\r\n");
    // The same for pieces that are unlocked without buying them.
    fs::write(root.join(LIST), "# x\nm+0000AAAA 1 1 1 1 1 A\nf+BBBB 1 1 1 1 1 B+ C\n").unwrap();
    assert_eq!(kept_list(root, b"m AAAA 1\nf BBBB 1\n").unwrap(), None);
    assert_eq!(kept_list(root, b"f+BBBB 1\n").unwrap().unwrap(), b"CCCC 2\r\nBBBB 1\r\n");
    // VISE makes the items from its list, so what a piece copies has to be right there, too. The next start is too late.
    assert_eq!(kept_list(root, b"m+AAAA 1\nf+BBBB 7\n").unwrap().unwrap(), b"0000AAAA 1\r\nCCCC 2\r\n0000BBBB 00000007\r\n");
}

#[test]
fn a_piece_copies_a_garment_without_a_picture_of_its_own() {
    let mut catalog: Catalog = serde_json::from_str(&CATALOG.replace(r#""sections":["#, r#""sections":[{"id":"0xB","like":{"m":"0x20","f":"0x21"},"stores":{"m":[0],"f":[0]}},"#)).unwrap();
    let mut piece: Piece = serde_json::from_value(serde_json::json!({"id": "a_b", "name": "A", "price": 5, "base": {"m": "0x10", "f": "0x11"}, "section": "0xA", "stores": null, "areas": []})).unwrap();
    let copies = |piece: &Piece, catalog: &Catalog| -> Vec<String> { item_lines(piece, catalog).unwrap().iter().map(|l| l.split(' ').skip(2).take(2).collect::<Vec<_>>().join(" ")).collect() };
    assert_eq!(copies(&piece, &catalog), ["10 10", "11 11"]);
    catalog.sections[1].like.f = Some("0x12".into());
    catalog.stands.insert("0x11".into(), "0x13".into());
    assert_eq!(copies(&piece, &catalog), ["10 10", "13 12"], "beside another one, as a mod may have moved it");
    piece.section = "0xB".into();
    assert_eq!(copies(&piece, &catalog), ["10 20", "13 21"]);
}

const CATALOG: &str = r#"{"tables":[["a.zmt","mods/platform/a.zmt"],["b.zmt","mods/platform/b.zmt"],["c.zmt","mods/platform/c.zmt"]],"pools":[],"stores":[{"keys":{"m":"0x1","f":"0x2"}}],"sections":[{"id":"0xA","like":{"m":"0x10","f":"0x11"},"stores":{"m":[0],"f":[0]}}],
    "garments":[{"colors":[{"m":{"item":"0x10","preset":"0x1","section":"0xA","areas":[{"layers":[0]}]},"f":{"item":"0x11","preset":"0x1","section":"0xA","areas":[{"layers":[0]}]}}]}]}"#;

/// A folder with only pieces, as this program has one of its own.
fn shelf(dir: &Path) -> Place {
    let tools = dir.join("tools");
    fs::create_dir_all(&tools).unwrap();
    fs::write(tools.join("catalog.json"), CATALOG).unwrap();
    Place { root: dir.to_owned(), game: PathBuf::new(), stores: String::new(), exe: PathBuf::new(), tools, shelf: true, library: false, prepare: false, vise: "" }
}

fn picture(shade: u8) -> Vec<u8> {
    let mut out = vec![];
    let mut writer = png::Encoder::new(&mut out, SIDE as u32, SIDE as u32);
    writer.set_color(png::ColorType::Rgba);
    writer.set_depth(png::BitDepth::Eight);
    writer.write_header().unwrap().write_image_data(&vec![shade; SIDE * SIDE * 4]).unwrap();
    out
}

fn draft(name: &str, shade: u8) -> Piece {
    let data = |shade| Some(format!("data:image/png;base64,{}", STANDARD.encode(picture(shade))));
    Piece {
        id: String::new(), name: name.into(), price: 45, automatic: false, base: Pair { m: Some("0x10".into()), f: Some("0x11".into()) }, section: "0xA".into(), stores: None,
        areas: vec![Area { mode: Mode::Picture, size: 1.0, m: data(shade), f: None }], tile: data(shade + 1), tinted_tile: false, thumb: None,
    }
}

const DRAWN: &str = r#"{"version":1,"areas":[{"mode":"picture","size":1,"items":[{"kind":"picture","src":"data:image/png;base64,AA"}],"other":null}]}"#;

fn files(root: &Path) -> Vec<String> {
    let mut all: Vec<_> = fs::read_dir(root.join(TEXTURES)).into_iter().flatten().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    all.sort();
    all
}

#[test]
fn a_piece_goes_from_one_folder_to_another() {
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (from, to) = (shelf(one.path()), shelf(two.path()));
    let first = save(&from, draft("First", 10), DRAWN.into()).unwrap();
    let second = save(&from, draft("Second", 10), DRAWN.into()).unwrap(); // The same pictures.
    assert_eq!(files(&from.root).len(), 2);
    let file = one.path().join("all.clothing");
    fs::write(&file, "an older export").unwrap();
    export(&from, &[first.id.clone(), second.id.clone()], &file).unwrap();
    assert!(export(&from, &["gone".into()], &file).is_err());

    let found = look(&to, std::slice::from_ref(&file)).unwrap();
    assert_eq!(found.iter().map(|f| (f.name.as_str(), f.here)).collect::<Vec<_>>(), [("First", false), ("Second", false)]);
    let came = import(&to, std::slice::from_ref(&file), false).unwrap();
    assert_eq!(came[0].id, first.id, "it is the same item in every folder");
    let json = |place: &Place| serde_json::to_string(&read_pieces(&place.root).unwrap()).unwrap();
    assert_eq!(json(&from), json(&to));
    assert_eq!(files(&from.root), files(&to.root));
    assert_eq!(fs::read_to_string(to.root.join(HOME).join(&first.id).join("design.json")).unwrap(), DRAWN);

    // Once more, as pieces of their own and then in place of the ones that are here.
    assert!(look(&to, std::slice::from_ref(&file)).unwrap().iter().all(|f| f.here));
    let again = import(&to, std::slice::from_ref(&file), false).unwrap();
    assert!(again[0].id != first.id && again[0].name == "First (2)", "{again:?}");
    assert_eq!(read_pieces(&to.root).unwrap().len(), 4);
    let mut other = read_pieces(&from.root).unwrap().remove(0);
    other.price = 99;
    other.automatic = true;
    other.tile = draft("", 30).tile;
    save(&from, other, DRAWN.into()).unwrap();
    export(&from, std::slice::from_ref(&first.id), &file).unwrap();
    import(&to, std::slice::from_ref(&file), true).unwrap();
    let pieces = read_pieces(&to.root).unwrap();
    assert_eq!((pieces.len(), pieces.iter().find(|p| p.id == first.id).unwrap().price), (4, 99));
    assert!(pieces.iter().find(|p| p.id == first.id).unwrap().automatic);
    assert_eq!(files(&to.root).len(), 3);
    for piece in pieces {
        remove(&to, std::slice::from_ref(&piece.id)).unwrap();
    }
    assert!(files(&to.root).is_empty());
}

#[test]
fn finished_pictures_stay_as_they_are() {
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (from, to) = (shelf(one.path()), shelf(two.path()));
    let piece = save(&from, draft("Shirt", 10), DRAWN.into()).unwrap();
    // As in a folder with a game: names of older pieces do not say what is in the file.
    let texture = |fill: u8| loose(&vec![fill; PACKED.iter().sum()]).unwrap();
    let (old, new) = (piece.areas[0].m.clone().unwrap(), "shirt-front");
    fs::remove_file(from.root.join(format!("{TEXTURES}/{old}.png"))).unwrap();
    fs::write(from.root.join(format!("{TEXTURES}/{new}.dgtex")), texture(1)).unwrap();
    let path = from.root.join(HOME).join(&piece.id).join("piece.json");
    fs::write(&path, fs::read_to_string(&path).unwrap().replace(&old, new)).unwrap();
    let file = one.path().join("shirt.clothing");
    export(&from, std::slice::from_ref(&piece.id), &file).unwrap();
    fs::create_dir_all(to.root.join(TEXTURES)).unwrap();
    fs::write(to.root.join(format!("{TEXTURES}/{new}.dgtex")), texture(2)).unwrap(); // Something else of that name.
    let came = import(&to, &[file], false).unwrap().remove(0);
    let name = came.areas[0].m.as_deref().unwrap();
    assert!(name.starts_with("clothes-"), "{name}");
    assert_eq!(fs::read(to.root.join(format!("{TEXTURES}/{name}.dgtex"))).unwrap(), texture(1));
    assert_eq!(fs::read(to.root.join(format!("{TEXTURES}/{new}.dgtex"))).unwrap(), texture(2));
}

#[test]
fn a_clothes_pack_can_come_in_again() {
    let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (from, to) = (shelf(one.path()), shelf(two.path()));
    let piece = save(&from, draft("Shirt", 10), DRAWN.into()).unwrap();
    let texture = loose(&vec![7; PACKED.iter().sum()]).unwrap();
    // As `export` writes one: the program first, and the pictures only among the finished files.
    let file = one.path().join("Clothes - Shirt.asi");
    let mut out = fs::File::create(&file).unwrap();
    out.write_all(&[b'M'; 5000]).unwrap();
    let mut zip = zip::ZipWriter::new(out);
    let contents = format!(r#"{{"format":"{FORMAT}","version":1,"pieces":["{}"]}}"#, piece.id).into_bytes();
    let mut entries = vec![("clothing.json".to_owned(), contents), (format!("{}/piece.json", piece.id), serde_json::to_vec(&piece).unwrap())];
    entries.extend(names(&piece).map(|name| (format!("pack/{TEXTURES}/{name}.dgtex"), texture.clone())));
    for (name, bytes) in entries {
        zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(&bytes).unwrap();
    }
    zip.finish().unwrap();
    assert_eq!(look(&to, std::slice::from_ref(&file)).unwrap()[0].name, "Shirt");
    assert_eq!(import(&to, &[file], false).unwrap()[0].id, piece.id);
    assert_eq!(files(&to.root).len(), 2);

    // It cannot be made without the plugin and the game, and then nothing is written.
    let new = one.path().join("New.asi");
    let ids = [piece.id];
    assert!(export(&from, &ids, &new).unwrap_err().to_string().contains(PLUGIN));
    fs::write(from.tools.join(PLUGIN), "an old one").unwrap();
    assert!(export(&from, &ids, &new).is_err());
    fs::write(from.tools.join(PLUGIN), "it has pack/clothes.txt in it").unwrap();
    assert_eq!(export(&from, &ids, &new).unwrap_err().to_string(), bench::NO_GAME);
    assert!(export(&from, &ids, &one.path().join("customclothes.asi")).unwrap_err().to_string().contains("another one"));
    assert!(!new.exists());
}

#[test]
fn a_clothes_pack_is_left_alone_while_it_is_there() {
    let dir = tempfile::tempdir().unwrap();
    let place = shelf(dir.path());
    let put = |rel: &str, text: &str| {
        let path = dir.path().join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    let here = |rel: &str| dir.path().join(rel).exists();
    let table = "mods/platform/a.zmt";
    put("plugins/Clothes - Café.asi", "");
    put(table, "a table");
    put("mods/textures/own.dgtex", "a texture");
    put("mods/textures/changed.dgtex", "changed since");
    put("mods/other.txt", "x");
    let sum = |text: &str| sha(text.as_bytes());
    put(PACK, &format!("# x\nfrom Clothes - Café.asi\n{} {table}\n{} mods/textures/own.dgtex\n{} mods/textures/own.dgtex\n{} mods/textures/changed.dgtex\n{} mods/other.txt\n{} mods/textures/../other.txt\n",
        sum("a table"), sum("an older one"), sum("a texture"), sum("before"), sum("x"), sum("x")));
    let error = save(&place, draft("Shirt", 10), DRAWN.into()).unwrap_err().to_string();
    assert!(error.contains("Clothes - Café.asi") && here(table) && here(PACK), "{error}");

    fs::remove_file(dir.path().join("plugins/Clothes - Café.asi")).unwrap();
    save(&place, draft("Shirt", 10), DRAWN.into()).unwrap();
    assert!(!here(table) && !here("mods/textures/own.dgtex") && !here(PACK));
    assert!(here("mods/textures/changed.dgtex") && here("mods/other.txt"), "only what the pack put there goes");
}

#[test]
fn the_version_of_the_game_is_read_from_its_program() {
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("game.exe");
    assert_eq!(version(&exe), None);
    let mut head = vec![0; 512];
    head[..2].copy_from_slice(b"MZ");
    head[0x3C] = 0x80;
    head[0x80..0x84].copy_from_slice(b"PE\0\0");
    head[0x88..0x8C].copy_from_slice(&0x0123_4567u32.to_le_bytes());
    head[0xD0..0xD4].copy_from_slice(&0x0089_ABCDu32.to_le_bytes());
    fs::write(&exe, &head).unwrap();
    assert_eq!(version(&exe).unwrap(), "01234567-0089abcd");
    fs::write(&exe, &head[..0x90]).unwrap();
    assert_eq!(version(&exe), None);
}

#[test]
fn an_old_vise_is_named() {
    let dir = tempfile::tempdir().unwrap();
    for (version, old) in [("0.9.5", true), ("0.8.11", true), ("0.9.10", false), ("0.9.11-beta", false), ("1.0.0", false), ("new", false)] {
        fs::write(dir.path().join("vise-bundle.json"), format!(r#"{{"version":"{version}"}}"#)).unwrap();
        assert_eq!(old_vise(dir.path()).is_some(), old, "{version}");
    }
}

#[test]
fn a_bad_file_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let place = shelf(dir.path());
    let file = dir.path().join("bad.clothing");
    let piece = |id: &str, picture: &str| serde_json::to_vec(&Piece { id: id.into(), tile: None,
        areas: vec![Area { mode: Mode::Picture, size: 1.0, m: Some(picture.into()), f: None }], ..draft("Bad", 1) }).unwrap();
    let contents = |id: &str| format!(r#"{{"format":"{FORMAT}","version":1,"pieces":["{id}"]}}"#).into_bytes();
    let design = |text: &str| DRAWN.replace("data:image/png;base64,AA", text).into_bytes();
    let pack = |entries: &[(&str, Vec<u8>)]| {
        let mut zip = zip::ZipWriter::new(fs::File::create(&file).unwrap());
        for (name, bytes) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    };
    let good = [("clothing.json", contents("a_1")), ("a_1/piece.json", piece("a_1", "p")), ("a_1/design.json", design("")), ("pictures/p.png", picture(3))];
    let with = |at: usize, name: &'static str, bytes: Vec<u8>| { let mut all = good.clone(); all[at] = (name, bytes); all };
    let bad = [
        with(0, "other.json", vec![]),
        with(0, "clothing.json", contents("a_1").iter().map(|&b| if b == b'1' { b'2' } else { b }).collect()),
        with(0, "clothing.json", contents("../a_1")),
        with(1, "a_1/piece.json", piece("a_2", "p")),
        with(1, "a_1/piece.json", piece("a_1", "../../p")),
        with(1, "a_1/piece.json", b"{".to_vec()),
        with(2, "a_1/design.json", design("https://example.com/x.png")),
        with(2, "a_1/design.json", br#"{"areas":[]}"#.to_vec()),
        with(3, "pictures/p.png", b"no picture".to_vec()),
        with(3, "pictures/p.dgtex", b"DGTX".to_vec()),
        with(3, "pictures/other.png", picture(3)),
    ];
    for (i, entries) in bad.iter().enumerate() {
        pack(entries);
        assert!(look(&place, std::slice::from_ref(&file)).is_err() && import(&place, std::slice::from_ref(&file), true).is_err(), "{i}");
    }
    fs::write(&file, "text").unwrap();
    assert!(format!("{:#}", look(&place, std::slice::from_ref(&file)).unwrap_err()).contains("no clothing"));
    assert!(read_pieces(&place.root).unwrap().is_empty() && files(&place.root).is_empty());
    pack(&good);
    assert_eq!(import(&place, &[file], false).unwrap()[0].id, "a_1");
}

/// With the game's real files: `CLOTHES_ROOT` is a folder with `tools\clothes`, `CLOTHES_GAME` the game, `CLOTHES_EXE` its program.
/// `CLOTHES_PIECES` has drafts as the page sends them, `CLOTHES_SAME` what the first one has to give.
#[test]
#[ignore = "needs the game"]
fn real_pieces() {
    let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
    let (root, game) = (var("CLOTHES_ROOT"), var("CLOTHES_GAME"));
    let place = Place { tools: root.join("tools/clothes"), root: root.clone(), exe: var("CLOTHES_EXE"), stores: "data".into(), game, shelf: false, library: false, prepare: false, vise: "" };
    let tables = serde_json::from_slice::<Catalog>(&fs::read(place.tools.join("catalog.json")).unwrap()).unwrap().tables;
    let started = std::time::Instant::now();
    let pieces = read_pieces(&root).unwrap();
    apply(&place, &pieces, &BTreeMap::new(), BTreeMap::new(), vec![]).unwrap();
    println!("{} pieces from before in {:?}", pieces.len(), started.elapsed());
    if let Ok(same) = std::env::var("CLOTHES_SAME") {
        for (_, table) in &tables {
            assert!(fs::read(root.join(table)).unwrap() == fs::read(Path::new(&same).join(table)).unwrap(), "{table} differs");
            println!("same: {table}");
        }
    }
    let mut drafts: Vec<_> = fs::read_dir(var("CLOTHES_PIECES")).unwrap().map(|e| e.unwrap().path()).collect();
    drafts.sort();
    for path in drafts {
        let started = std::time::Instant::now();
        let piece: Piece = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        // Import validates the editable design as well as the rendered prints.
        let areas: Vec<_> = piece.areas.iter().map(|area| {
            let items = area.m.as_ref().or(area.f.as_ref()).map(|src| serde_json::json!({
                "kind": "picture", "src": src, "x": 0.5, "y": 0.5, "w": 1, "ratio": 1, "turn": 0
            }));
            serde_json::json!({"mode": area.mode, "size": area.size, "items": items.into_iter().collect::<Vec<_>>(), "other": null})
        }).collect();
        let design = serde_json::json!({"version": 1, "areas": areas});
        let piece = save(&place, piece, design.to_string()).unwrap();
        println!("{} is {} in {:?}", path.display(), piece.id, started.elapsed());
    }
    println!("{}", fs::read_to_string(root.join(LIST)).unwrap());
    // Out, away and in again gives the same folder.
    let started = std::time::Instant::now();
    let file = root.join("all.clothing");
    let pieces = read_pieces(&root).unwrap();
    export(&place, &pieces.iter().map(|p| p.id.clone()).collect::<Vec<_>>(), &file).unwrap();
    println!("{} pieces are {} bytes in {:?}", pieces.len(), fs::metadata(&file).unwrap().len(), started.elapsed());
    // As clothes packs: all of them, and a group.
    if let Ok(to) = std::env::var("CLOTHES_PACKS") {
        for (name, some) in [("Clothes - all.asi", &pieces[..]), ("Clothes - group.asi", &pieces[..pieces.len().min(2)])] {
            let started = std::time::Instant::now();
            let to = Path::new(&to).join(name);
            export(&place, &some.iter().map(|p| p.id.clone()).collect::<Vec<_>>(), &to).unwrap();
            println!("{name}: {} bytes in {:?}", fs::metadata(&to).unwrap().len(), started.elapsed());
            assert_eq!(serde_json::to_string(&unpack(&to).unwrap().into_iter().map(|p| p.piece).collect::<Vec<_>>()).unwrap(), serde_json::to_string(some).unwrap());
        }
    }
    let state = || -> BTreeMap<String, String> { serde_json::from_slice::<Owned>(&fs::read(root.join(OWNED)).unwrap()).unwrap().files };
    let before = state();
    for piece in &pieces {
        remove(&place, std::slice::from_ref(&piece.id)).unwrap();
    }
    assert!(state().is_empty(), "{:?}", state());
    let started = std::time::Instant::now();
    import(&place, std::slice::from_ref(&file), false).unwrap();
    println!("in again in {:?}", started.elapsed());
    let after = state();
    assert_eq!(before.keys().collect::<Vec<_>>(), after.keys().collect::<Vec<_>>());
    println!("differ: {:?}", before.iter().filter(|(k, v)| after[*k] != **v).map(|(k, _)| k).collect::<Vec<_>>());
    assert_eq!(before[LIST], after[LIST]);
    assert_eq!(serde_json::to_string(&pieces).unwrap(), serde_json::to_string(&read_pieces(&root).unwrap()).unwrap());
    fs::remove_file(file).unwrap();
    // All but this one, which was there before the drafts.
    if let Ok(stays) = std::env::var("CLOTHES_KEEP") {
        fs::write(root.join(KEPT), format!("{:08X} 12345678\n", joaat(&format!("{stays}_m")))).unwrap();
        for piece in read_pieces(&root).unwrap().iter().filter(|p| p.id != stays) {
            remove(&place, std::slice::from_ref(&piece.id)).unwrap();
        }
        assert_eq!(fs::read_dir(root.join(HOME)).unwrap().count(), 3, "only that piece, the list and the checksums are left");
        assert_eq!(fs::read_dir(root.join(TEXTURES)).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("clothes-")).count(), 0);
        let same = std::env::var("CLOTHES_SAME").unwrap();
        for (_, table) in &tables {
            assert!(fs::read(root.join(table)).unwrap() == fs::read(Path::new(&same).join(table)).unwrap(), "{table} differs");
        }
        println!("removed again, all as before");
    }
}

#[test]
fn a_template_is_only_written_as_a_picture() {
    let dir = tempfile::tempdir().unwrap();
    let to = dir.path().join("Blank hoodie - Men.png");
    let picture = STANDARD.encode(b"\x89PNG\r\n\x1a\nrest");
    template(&to, &picture).unwrap();
    assert!(fs::read(&to).unwrap().ends_with(b"rest"));
    assert!(template(&dir.path().join("a.exe"), &picture).is_err() && template(&to, &STANDARD.encode("text")).is_err() && template(&to, "?").is_err());
    assert!(fs::read(&to).unwrap().ends_with(b"rest"));
}

#[test]
fn each_step_says_what_is_done_and_only_goes_forward() {
    let said = Mutex::new(vec![]);
    let say = |step: &Step| said.lock().unwrap().push((step.text.clone(), step.percent, step.until));
    let dir = tempfile::tempdir().unwrap();
    let place = shelf(dir.path());
    let tools = Tools { pictures: AtomicUsize::new(2), say: &say, ..Tools::of(&place) };
    tools.step(|_| ());
    for share in TABLE_SHARES {
        tools.step(|done| { done.lists += 1; done.share += share });
    }
    for _ in 0..2 {
        tools.step(|done| { done.pictures += 1; done.share += 2 });
    }
    tools.last("Putting the files in place…");
    let said = said.into_inner().unwrap();
    assert_eq!(said[0].0, "Pictures 0 of 2 · Game lists 0 of 3");
    assert_eq!(said[3].0, "Pictures 0 of 2");
    assert_eq!(said[5].0, "Checking…");
    assert!(said.is_sorted_by_key(|step| step.1) && said[0].1 == 0 && said[5].1 == 97, "{said:?}");
    assert!(said[..5].iter().all(|step| step.1 < step.2 && step.2 < 100), "{said:?}");
}

#[test]
fn an_older_plugin_is_replaced_with_the_next_piece() {
    let dir = tempfile::tempdir().unwrap();
    let place = Place { prepare: true, stores: "data".into(), game: dir.path().join("game"), ..shelf(dir.path()) };
    fs::create_dir_all(dir.path().join("game/data")).unwrap();
    fs::create_dir_all(dir.path().join("plugins")).unwrap();
    fs::write(place.tools.join(PLUGIN), "new").unwrap();
    let added = || { let mut folder = BTreeMap::new(); prepare(&place, &mut folder).unwrap(); folder };
    let whole = BTreeMap::from([(format!("plugins/{PLUGIN}"), b"new".to_vec())]);
    assert_eq!(added(), whole);
    fs::write(dir.path().join("plugins").join(PLUGIN), "older").unwrap();
    assert_eq!(added(), whole);
    commit(dir.path(), whole, vec![]).unwrap();
    assert!(added().is_empty());
}

#[test]
fn the_library_has_room_for_more_than_a_game() {
    let (one, two, three) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (from, library, other) = (shelf(one.path()), Place { library: true, ..shelf(two.path()) }, Place { library: true, ..shelf(three.path()) });
    let id = save(&from, draft("Shirt", 10), DRAWN.into()).unwrap().id;
    let many = (0..MAX_ITEMS + 10).map(|i| {
        let mut packet = packets(&from.root, std::slice::from_ref(&id)).unwrap().remove(0);
        packet.piece.id = format!("shirt_{i}");
        packet
    }).collect();
    let ids: Vec<_> = bring(&library, many, true).unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(ids.len(), MAX_ITEMS + 10);
    save(&library, draft("One more", 40), DRAWN.into()).unwrap();
    // All of them in one file, and back.
    let file = one.path().join("all.clothing");
    export(&library, &ids, &file).unwrap();
    import(&other, &[file], false).unwrap();
    assert_eq!(read_pieces(&other.root).unwrap().len(), MAX_ITEMS + 10);
}

#[test]
fn the_library_keeps_pieces_that_are_not_in_the_folder() {
    let (one, two, three) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (from, place, library) = (shelf(one.path()), shelf(two.path()), Place { library: true, ..shelf(three.path()) });
    let ids = [10, 40].map(|shade| save(&from, draft(&format!("Shirt {shade}"), shade), DRAWN.into()).unwrap().id);
    let file = one.path().join("Clothes - Summer.clothing");
    export(&from, &ids, &file).unwrap();
    import(&library, &[file], false).unwrap();
    assert_eq!(list(&library, false).unwrap().from, ids.iter().map(|id| (id.clone(), "Summer".to_owned())).collect());
    assert!(read_pieces(&place.root).unwrap().is_empty());

    // A failed move leaves the selection intact. A successful one moves its pictures too.
    let json = |place: &Place| serde_json::to_string(&read_pieces(&place.root).unwrap()).unwrap();
    let original = (json(&library), files(&library.root));
    assert!(enable(&library, &place, &[ids[0].clone(), "gone".into()]).is_err());
    assert_eq!((json(&library), files(&library.root)), original);
    enable(&library, &place, &ids).unwrap();
    assert_eq!((json(&place), files(&place.root)), original);
    assert!(list(&library, false).unwrap().pieces.is_empty());
    assert!(files(&library.root).is_empty());
    // What was changed there comes back with it, in the same group.
    let mut piece = read_pieces(&place.root).unwrap().remove(0);
    (piece.price, piece.tile) = (99, draft("", 70).tile);
    let piece = save(&place, piece, DRAWN.replace("size\":1", "size\":2")).unwrap();
    put_away(&library, &place, std::slice::from_ref(&piece.id)).unwrap();
    assert_eq!(read_pieces(&place.root).unwrap().len(), 1);
    let there = read_pieces(&library.root).unwrap();
    assert!(there.len() == 1 && there.iter().any(|p| p.id == piece.id && p.price == 99 && p.tile == piece.tile));
    assert!(fs::read_to_string(library.root.join(HOME).join(&piece.id).join("design.json")).unwrap().contains("size\":2"));
    assert_eq!(files(&library.root).len(), 2, "only the returned piece's pictures");
    assert_eq!(list(&library, false).unwrap().from[&piece.id], "Summer");

    // One of the user's own has no file, and a missing one changes nothing.
    let own = save(&place, draft("Mine", 100), DRAWN.into()).unwrap().id;
    let before = json(&place);
    assert!(put_away(&library, &place, &[own.clone(), "gone".into()]).is_err());
    assert_eq!((json(&place), read_pieces(&library.root).unwrap().len()), (before, 1));
    put_away(&library, &place, &[own.clone(), ids[1].clone()]).unwrap();
    assert!(read_pieces(&place.root).unwrap().is_empty() && files(&place.root).is_empty());
    assert!(!list(&library, false).unwrap().from.contains_key(&own));
    remove(&library, &[ids[0].clone(), own]).unwrap();
    assert_eq!(read_pieces(&library.root).unwrap().len(), 1);
    // Reimporting a pack must not overwrite a live edit.
    let first = enable(&library, &place, &ids[1..]).unwrap();
    import(&library, &[one.path().join("Clothes - Summer.clothing")], true).unwrap();
    let second = enable(&library, &place, &ids[1..]).unwrap();
    assert_ne!(first[0].id, second[0].id);
    assert_eq!(read_pieces(&place.root).unwrap().len(), 2);

}

#[test]
fn only_a_picture_can_be_dropped_on_a_print() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a.png");
    fs::write(&file, picture(9)).unwrap();
    assert!(dropped(&file).unwrap().starts_with("data:image/png;base64,iVBOR"));
    fs::write(&file, b"some text that is not a picture").unwrap();
    assert!(dropped(&file).unwrap_err().to_string().contains("PNG, JPG or WebP"));
    assert!(dropped(&dir.path().join("gone.png")).is_err());
    assert!(dropped(dir.path()).is_err());
}

#[test]
fn pieces_of_an_earlier_version_are_made_again() {
    let dir = tempfile::tempdir().unwrap();
    let piece = |item: &str| -> Piece { serde_json::from_value(serde_json::json!({"id": "a_b", "name": "A", "price": 1, "base": {"m": item, "f": null}, "section": "0x1", "stores": null, "areas": []})).unwrap() };
    let tools = dir.path().join("tools");
    let (blank, shirt) = (piece("blank-cap-white-m"), piece("whole-white-m"));
    let made = |text: &str| { fs::create_dir_all(dir.path().join(HOME)).unwrap(); fs::write(dir.path().join(OWNED), text).unwrap() };
    assert!(!outdated(dir.path(), &tools, std::slice::from_ref(&blank)), "nothing was made here yet");
    made(r#"{"files": {}}"#);
    assert!(outdated(dir.path(), &tools, &[shirt.clone(), blank.clone()]));
    made(r#"{"files": {}, "made": 1}"#);
    assert!(outdated(dir.path(), &tools, &[shirt]), "it may have the picture of another garment");
    made(&format!(r#"{{"files": {{}}, "made": {MADE}}}"#));
    assert!(!outdated(dir.path(), &tools, std::slice::from_ref(&blank)));
    let plugin = |dir: &Path, text: &str| { fs::create_dir_all(dir).unwrap(); fs::write(dir.join(PLUGIN), text).unwrap() };
    plugin(&tools, "new");
    assert!(!outdated(dir.path(), &tools, std::slice::from_ref(&blank)), "without a plugin there, someone took it out");
    plugin(&dir.path().join("plugins"), "old");
    assert!(outdated(dir.path(), &tools, std::slice::from_ref(&blank)) && !outdated(dir.path(), &tools, &[]));
    plugin(&dir.path().join("plugins"), "new");
    assert!(!outdated(dir.path(), &tools, &[blank]));
}

/// Like `real_mods`. `CLOTHES_THEIRS` is a table of clothing records with the item `CLOTHES_ITEM`, `CLOTHES_FILE` has pieces.
#[test]
#[ignore = "needs the game and mods"]
fn real_pieces_with_those_of_others() {
    let var = |n: &str| PathBuf::from(std::env::var(n).unwrap());
    let (root, game, tools) = (var("CLOTHES_ROOT"), var("CLOTHES_GAME"), var("CLOTHES_TOOLS"));
    let item = u32::from_str_radix(&std::env::var("CLOTHES_ITEM").unwrap(), 16).unwrap();
    let catalog: Catalog = serde_json::from_slice(&fs::read(tools.join("catalog.json")).unwrap()).unwrap();
    let place = Place { root: root.clone(), stores: crate::game::textures(&game).unwrap(), exe: crate::places::game_exe(&game).unwrap(), game, tools, shelf: false, library: false, prepare: true, vise: "" };
    let theirs = fs::read(var("CLOTHES_THEIRS")).unwrap();
    let [table, aside] = [catalog.tables[2].1.clone(), format!("{}/{}", others::ASIDE, catalog.tables[2].0)].map(|p| root.join(p));
    let has = |bytes: &[u8], n: u32| bytes.windows(4).any(|w| w == n.to_le_bytes());
    let stale = || stale(&root, &others::look(&place, &mine(&root).unwrap()).unwrap()).unwrap();
    let both = |what: &str| {
        let bytes = fs::read(&table).unwrap();
        let own = read_pieces(&root).unwrap();
        assert!(has(&bytes, item), "{what}: theirs");
        for piece in &own { for (who, _) in piece.base.each() { assert!(has(&bytes, number(piece, who)), "{what}: {}", piece.name) } }
        assert!(!own.is_empty() && !stale(), "{what}");
        let found = others::look(&place, &mine(&root).unwrap()).unwrap();
        let listed: Vec<_> = found.mods.iter().map(|m| (m.name.as_str(), m.pieces.len())).collect();
        println!("{what}: {listed:?}");
        assert!(found.mods.iter().map(|m| m.pieces.len()).sum::<usize>() < 4, "none of the user's is taken for another mod's");
    };
    let timed = |what: &str, act: &dyn Fn()| { let t = std::time::Instant::now(); act(); println!("{what} in {:?}", t.elapsed()) };

    timed("in", &|| { import(&place, &[var("CLOTHES_FILE")], false).unwrap(); });
    if std::env::var("CLOTHES_PLAIN").is_ok() { return timed("again", &|| remove(&place, &[]).unwrap()) }
    both("on top of an archive");
    assert!(!aside.exists());
    // Another mod puts its table over ours.
    fs::write(&table, &theirs).unwrap();
    assert!(stale());
    timed("repair", &|| remove(&place, &[]).unwrap());
    both("on top of a table in the same place");
    assert!(fs::read(&aside).unwrap() == theirs);
    // Without its file it is gone.
    fs::remove_file(&table).unwrap();
    assert!(stale());
    timed("repair", &|| remove(&place, &[]).unwrap());
    both("on top of the archive again");
    assert!(!aside.exists());
    // It comes back when the last piece goes.
    fs::write(&table, &theirs).unwrap();
    remove(&place, &[]).unwrap();
    let ids: Vec<_> = read_pieces(&root).unwrap().into_iter().map(|p| p.id).collect();
    timed("out", &|| remove(&place, &ids).unwrap());
    assert!(fs::read(&table).unwrap() == theirs && !aside.exists() && !root.join(&catalog.tables[0].1).exists());
    assert!(Owned::of(&root).unwrap().files.is_empty());
    let left = others::look(&place, &mine(&root).unwrap()).unwrap();
    assert!(left.mods.iter().any(|m| m.pieces.iter().any(|p| p.id.eq_ignore_ascii_case(&format!("0x{item:08x}")))), "it is still found");
    fs::remove_file(&table).unwrap();
}

#[test]
fn a_table_of_another_mod_is_kept_and_comes_back() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let catalog: Catalog = serde_json::from_str(r#"{"tables":[["a.zmt","mods/platform/a.zmt"]],"pools":[],"garments":[],"stores":[],"sections":[]}"#).unwrap();
    let (table, aside) = ("mods/platform/a.zmt", format!("{}/a.zmt", others::ASIDE));
    let mut owned = Owned::default();
    let step = |owned: &Owned, made: Option<&str>| {
        let (mut folder, mut gone) = (BTreeMap::new(), vec![]);
        let made: BTreeMap<_, _> = made.iter().map(|m| (table.to_owned(), m.as_bytes().to_vec())).collect();
        set_aside(root, &catalog, owned, &made, &mut folder, &mut gone).unwrap();
        folder.extend(made);
        let says = (folder.keys().cloned().collect::<Vec<_>>(), gone.clone());
        commit(root, folder, gone).unwrap();
        says
    };
    let read = |rel: &str| fs::read_to_string(root.join(rel)).ok();
    fs::create_dir_all(root.join("mods/platform")).unwrap();
    fs::write(root.join(table), "theirs").unwrap();
    assert_eq!(step(&owned, None), (vec![], vec![]), "without own pieces nothing is touched");
    step(&owned, Some("both"));
    assert_eq!((read(table).unwrap(), read(&aside).unwrap()), ("both".into(), "theirs".into()));
    owned.files.insert(table.into(), sha(b"both"));
    assert_eq!(step(&owned, Some("both")).0, [table], "what is kept stays");
    // A newer one of theirs.
    fs::write(root.join(table), "newer").unwrap();
    step(&owned, Some("both"));
    assert_eq!(read(&aside).unwrap(), "newer");
    step(&owned, None);
    assert_eq!((read(table).unwrap(), read(&aside)), ("newer".into(), None));
    // Taken out together with the other mod.
    step(&owned, Some("both"));
    fs::remove_file(root.join(table)).unwrap();
    step(&owned, Some("both"));
    assert_eq!((read(table).unwrap(), read(&aside)), ("both".into(), None));
}

#[test]
fn items_of_other_mods_take_places() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("mods/clothes")).unwrap();
    assert_eq!(taken(dir.path(), &BTreeSet::new()).unwrap(), 0);
    fs::write(dir.path().join(KEPT), "# x\n0000000A 1\n0000000B 1\n0000000C 1\nnot one\n").unwrap();
    fs::write(dir.path().join(LIST), "# x\nitem 0000000A 5\n").unwrap();
    assert_eq!(taken(dir.path(), &BTreeSet::new()).unwrap(), 2);
    assert_eq!(taken(dir.path(), &BTreeSet::from([11])).unwrap(), 1);
    fs::write(dir.path().join(LIST), "# x\nm+0000000A 5\n").unwrap();
    assert_eq!(taken(dir.path(), &BTreeSet::new()).unwrap(), 2);
}
