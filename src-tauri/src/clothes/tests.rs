use super::*;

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
    assert_eq!(without_removed(root, b"").unwrap(), None);
    fs::create_dir_all(root.join(HOME)).unwrap();
    fs::write(root.join(LIST), "# x\nm 0000AAAA 1 1 1 1 1 A\nf BBBB 1 1 1 1 1 B\n").unwrap();
    fs::write(root.join(KEPT), "0000AAAA 1\r\nCCCC 2\r\nBBBB 3\r\n").unwrap();
    assert_eq!(without_removed(root, b"m AAAA 1\nf BBBB 1\n").unwrap(), None);
    assert_eq!(without_removed(root, b"# y\nf BBBB 1\n").unwrap().unwrap(), b"CCCC 2\r\nBBBB 3\r\n");
    assert_eq!(without_removed(root, b"").unwrap().unwrap(), b"CCCC 2\r\n");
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
        id: String::new(), name: name.into(), price: 45, base: Pair { m: Some("0x10".into()), f: Some("0x11".into()) }, section: "0xA".into(), stores: None,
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
    other.tile = draft("", 30).tile;
    save(&from, other, DRAWN.into()).unwrap();
    export(&from, std::slice::from_ref(&first.id), &file).unwrap();
    import(&to, std::slice::from_ref(&file), true).unwrap();
    let pieces = read_pieces(&to.root).unwrap();
    assert_eq!((pieces.len(), pieces.iter().find(|p| p.id == first.id).unwrap().price), (4, 99));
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
        let piece = save(&place, piece, "{}".into()).unwrap();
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

    // In the folder they are the same items, and the library still has them.
    let json = |place: &Place| serde_json::to_string(&read_pieces(&place.root).unwrap()).unwrap();
    enable(&library, &place, &ids).unwrap();
    assert_eq!((json(&place), files(&place.root)), (json(&library), files(&library.root)));
    // What was changed there comes back with it, in the same group.
    let mut piece = read_pieces(&place.root).unwrap().remove(0);
    (piece.price, piece.tile) = (99, draft("", 70).tile);
    let piece = save(&place, piece, DRAWN.replace("size\":1", "size\":2")).unwrap();
    put_away(&library, &place, std::slice::from_ref(&piece.id)).unwrap();
    assert_eq!(read_pieces(&place.root).unwrap().len(), 1);
    let there = read_pieces(&library.root).unwrap();
    assert!(there.len() == 2 && there.iter().any(|p| p.id == piece.id && p.price == 99 && p.tile == piece.tile));
    assert!(fs::read_to_string(library.root.join(HOME).join(&piece.id).join("design.json")).unwrap().contains("size\":2"));
    assert_eq!(files(&library.root).len(), 4, "the old tile is gone");
    assert_eq!(list(&library, false).unwrap().from[&piece.id], "Summer");

    // One of the user's own has no file, and a missing one changes nothing.
    let own = save(&place, draft("Mine", 100), DRAWN.into()).unwrap().id;
    let before = json(&place);
    assert!(put_away(&library, &place, &[own.clone(), "gone".into()]).is_err());
    assert_eq!((json(&place), read_pieces(&library.root).unwrap().len()), (before, 2));
    put_away(&library, &place, &[own.clone(), ids[1].clone()]).unwrap();
    assert!(read_pieces(&place.root).unwrap().is_empty() && files(&place.root).is_empty());
    assert!(!list(&library, false).unwrap().from.contains_key(&own));
    remove(&library, &[ids[0].clone(), own]).unwrap();
    assert_eq!(read_pieces(&library.root).unwrap().len(), 1);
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
fn only_blanks_of_an_earlier_version_are_made_again() {
    let dir = tempfile::tempdir().unwrap();
    let piece = |item: &str| -> Piece { serde_json::from_value(serde_json::json!({"id": "a_b", "name": "A", "price": 1, "base": {"m": item, "f": null}, "section": "0x1", "stores": null, "areas": []})).unwrap() };
    let tools = dir.path().join("tools");
    let (blank, shirt) = (piece("blank-cap-white-m"), piece("whole-white-m"));
    let made = |text: &str| { fs::create_dir_all(dir.path().join(HOME)).unwrap(); fs::write(dir.path().join(OWNED), text).unwrap() };
    assert!(!outdated(dir.path(), &tools, std::slice::from_ref(&blank)), "nothing was made here yet");
    made(r#"{"files": {}}"#);
    assert!(outdated(dir.path(), &tools, &[shirt.clone(), blank.clone()]));
    assert!(!outdated(dir.path(), &tools, &[shirt]), "the T-shirt was right before");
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
