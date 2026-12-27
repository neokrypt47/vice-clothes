// The clothes made with Vice Clothes as items of their own in the game. Each line of
// mods\clothes\clothes.txt is one, for men or for women (the game sells every garment that way).
//
// The clothes themselves are data: prints and shop pictures in mods\textures, clothing records, print
// presets and shop tiles in mods\platform. This plugin adds the items: copies of the game's garments
// through VISE's own functions. VISE gives a copy its own number, also where an item names its clothing
// record, and ours has that number. So it wears our print by itself. The game's garments stay as they are.
//
// The same plugin is the program part of a clothes pack, an .asi with its clothes inside (pack.h).
#include <windows.h>
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <string>
#include <vector>
#include <vise.h>
#include "find.h"
#include "pack.h"

namespace {

struct Piece {
    uint32_t item, original; // an item's clothing record has the item's number
    uint32_t like;           // the game's item it hangs beside, on the same shelf
    uint32_t price, section; // dollars; the shelf
    std::vector<uint32_t> stores; // the stock lists it is on
    std::string name;
    int who; // 0 men, 1 women
    const char* told = nullptr;
    bool waiting = false;
    bool automatic = false; // unlocked without buying it
    bool locked = false;    // still to be unlocked, when its person is played
};
constexpr const char* people[] = {"men", "women"};
constexpr uint32_t persons[] = {0x072B3FF4, 0xD058819F}; // the game's number of the person who wears them
constexpr size_t pieces_max = 60; // VISE keeps 64 for the next start
std::vector<Piece> pieces;        // by number; does not change once the hooks are in
constexpr double every = 1.0;   // seconds between tries
constexpr int tries_max = 120;  // each time the player enters the world

find::Places places; // the game's own lookups, found at each start
using ClothingFn = void* (*)(uint8_t set, uint32_t number);
using ItemFn = uint8_t* (*)(void* manager, uint32_t item);

const vise_host_api_v1* host;
uint8_t* base;
vise_handle_t tick;

void say(vise_log_level_t level, const char* format, ...)
{
    static const char own[] = "Vice Clothes: ";
    constexpr size_t start = sizeof own - 1;
    char text[640];
    memcpy(text, own, start);
    va_list args;
    va_start(args, format);
    vsnprintf(text + start, sizeof text - start, format, args);
    va_end(args);
    host->log(host->ctx, level, {text, strlen(text)});
}

// 1 the item wears our clothing record, 0 no such item yet, -1 the record is not in the game,
// -2 the item is not the copy we know, or names another record.
int look(const Piece& j)
{
    __try {
        void* manager = *(void**)(base + places.items_global);
        if (!manager || !*(void**)(base + places.clothing_global)) return 0;
        if (!((ClothingFn)(base + places.clothing))(0, j.item)) return -1;
        const uint8_t* info = ((ItemFn)(base + places.items))(manager, j.item);
        if (!info) return 0;
        const bool ours = *(const uint32_t*)(info + 0x08) == j.item, wears = *(const uint32_t*)(info + 0x28) == j.item;
        return ours && wears ? 1 : -2;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return 0;
    }
}

// Buying asks the game's unlock table about the item and refuses what it does not know. VISE answers that
// for added items, but one plugin only can hook that function, and another mod may have it. So the answer is given in the two questions that function asks the table, for our items.
constexpr uint8_t may = 2 | 4 | 8; // unlocked, visible, for sale; the other bits are not ours to answer
using KnownFn = bool (*)(void* table, uint32_t item);
using AllowedFn = bool (*)(void* table, uint32_t item, uint8_t mask);
KnownFn known_original;
AllowedFn allowed_original;
vise_handle_t hooks[3];
std::atomic<uint64_t> asked; // bit per piece: the game asked whether it is for sale, and heard yes

int ours(uint32_t item)
{
    const auto at = std::lower_bound(pieces.begin(), pieces.end(), item, [](const Piece& p, uint32_t n) { return p.item < n; });
    return at != pieces.end() && at->item == item ? (int)(at - pieces.begin()) : -1;
}

bool known(void* table, uint32_t item)
{
    return ours(item) >= 0 || known_original(table, item);
}

bool allowed(void* table, uint32_t item, uint8_t mask)
{
    const int i = ours(item);
    if (i < 0 || !(mask & may)) return allowed_original(table, item, mask);
    if (mask & 8) asked.fetch_or(1ull << i, std::memory_order_relaxed);
    return true;
}

// Which store sells what: its menu asks with (item, set, store's list, section, ...), section
// 0 for any. An added item is on no list, and VISE says yes to every store. Ours is on the lists and the
// shelf that its line names. Other questions, as from the wardrobe, get the answer of the item beside it.
constexpr uint32_t shop_set[] = {0x39C5D33F, 0x9D28EA9C};
struct Question { uint64_t *args, *answer; int32_t state, pad; uint64_t rest[8]; };
using StockFn = void (*)(Question*);
StockFn stock_original;

void stock(Question* q)
{
    const int i = q->state < 0 ? -1 : ours((uint32_t)q->args[0]);
    if (i < 0) return stock_original(q);
    const Piece& p = pieces[i];
    uint64_t args[5];
    memcpy(args, q->args, sizeof args); // the answer may go where the arguments are
    const uint32_t set = (uint32_t)args[1], store = (uint32_t)args[2], section = (uint32_t)args[3];
    if (store && (set == shop_set[0] || set == shop_set[1])) {
        *q->answer = set == shop_set[p.who] && (!section || section == p.section)
            && std::find(p.stores.begin(), p.stores.end(), store) != p.stores.end();
        return;
    }
    uint64_t answer = 0;
    args[0] = p.like;
    Question one{args, &answer, q->state, 0, {}};
    stock_original(&one);
    *q->answer = answer;
}

bool hook(uint32_t rva, void* detour, void** original, vise_handle_t& handle, const char* without)
{
    if (!rva) return say(VISE_LOG_WARN, "%s: another mod or version has changed a function of the game", without), false;
    uint8_t bytes[12]; // that it was found by, so VISE sees if someone was faster
    __try {
        memcpy(bytes, base + rva, sizeof bytes);
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
    vise_hook_desc_v1 d{};
    d.size = sizeof d;
    d.target_rva = rva;
    d.detour = detour;
    d.original = original;
    d.expected = bytes;
    d.expected_len = sizeof bytes;
    const vise_status_t r = host->register_hook(host->ctx, &d, &handle);
    if (r != VISE_OK) say(VISE_LOG_WARN, "%s: no hook at +%X (%d)", without, rva, (int)r);
    return r == VISE_OK;
}

bool call(const char* native, vise_native_ctx_v1& c, uint32_t n, uint64_t a = 0, uint64_t b = 0, uint64_t d = 0)
{
    uint64_t hash = 0;
    c = {};
    c.size = sizeof c;
    c.arg_count = n;
    c.args[0] = a, c.args[1] = b, c.args[2] = d;
    return host->resolve_native_name(host->ctx, {native, strlen(native)}, &hash) == VISE_OK
        && host->invoke_native(host->ctx, hash, &c) == VISE_OK;
}

int item_call(const char* native, uint32_t n, uint64_t a, uint64_t b, uint64_t d = 0)
{
    vise_native_ctx_v1 c;
    return call(native, c, n, a, b, d) ? (int32_t)c.returns[0] : -100;
}

bool in_world()
{
    vise_native_ctx_v1 c;
    if (!call("PLAYER::PLAYER_PED_ID", c, 0)) return false;
    const bool none = !(c.returns[0] | c.returns[1]), invalid = (c.returns[0] & c.returns[1]) == ~0ull;
    return !none && !invalid;
}

// Nullptr when the piece is in the game, else what is missing.
const char* add(const Piece& p, int& code)
{
    code = look(p); // before anything else: without its record it would be no garment at all
    if (code == -1) return "its clothing record is not in the game (mods\\platform)";
    if ((code = item_call("VISE::_ITEM_INFO_ADD", 2, p.item, p.original)) < 1) return "item not added";
    if ((code = look(p)) != 1) return "item without its clothing record";
    if ((code = item_call("VISE::_ITEM_SET_NAME", 2, p.item, (uint64_t)p.name.c_str())) < 1) return "no name";
    if ((code = item_call("VISE::_ITEM_SET_ADD_LIKE", 2, p.item, p.like)) < 0) return "on no rack";
    const int racks = code;
    if ((code = item_call("VISE::_STORE_ITEM_ADD", 3, p.item, p.price, p.original)) < 1) return "not for sale";
    const int kept = item_call("VISE::_ITEM_INFO_PRELOAD", 2, p.item, p.original);
    say(VISE_LOG_INFO, "%s (%s, %08X) is on %d more lists, $%u%s", p.name.c_str(), people[p.who], p.item, racks, p.price,
        kept == 1 ? "" : ", but not kept for the next start");
    return nullptr;
}

// Who is being played: 0 or 1 as in Piece::who, -1 if that is not known or just changing.
int played()
{
    vise_native_ctx_v1 c;
    if (call("PLAYER::_GET_PLAYER_CHARACTER_SWAP_ACTIVE", c, 0) && (uint8_t)c.returns[0]) return -1;
    if (!call("PLAYER::_GET_PLAYER_CHARACTER_HASH", c, 1)) return -1;
    const auto at = std::find(std::begin(persons), std::end(persons), (uint32_t)c.returns[0]);
    return at == std::end(persons) ? -1 : (int)(at - std::begin(persons));
}

// Nullptr when the piece is in the wardrobe of the person being played, else what is wrong.
const char* unlock(const Piece& p, int& code)
{
    if ((code = item_call("VISE::_WARDROBE_HAS_ITEM", 2, 0, p.item)) < 0) return "wardrobe unavailable";
    if (code) return nullptr;
    int slot = item_call("VISE::_WARDROBE_SLOT_OF", 1, p.original, 0);
    if (!slot) slot = item_call("VISE::_WARDROBE_SLOT_OF", 1, p.item, 0);
    if (!slot || slot == -100) return code = slot, "wardrobe slot unavailable";
    code = item_call("VISE::_WARDROBE_GRANT", 3, p.item, (uint32_t)slot, 1);
    if (code != 0 && code != 1) return "wardrobe grant failed";
    say(VISE_LOG_INFO, "Unlocked %s (%s, %08X)", p.name.c_str(), people[p.who], p.item);
    return nullptr;
}

// VISE unlocks for the person being played, whoever a piece is for. So each piece waits until its own person is played.
void unlock_all(bool fresh)
{
    static int before = -1, tries = 0;
    if (fresh) before = -1;
    if (std::none_of(pieces.begin(), pieces.end(), [](const Piece& p) { return p.locked; })) return;
    const int who = played();
    if (who != before) { // it has to be the same one twice, as the wardrobe may change a moment later
        before = who, tries = 0;
        return;
    }
    if (who < 0 || tries >= tries_max) return;
    int left = 0;
    for (Piece& p : pieces) {
        if (!p.locked || p.waiting || p.who != who) continue;
        int code = 0;
        const char* why = unlock(p, code);
        p.locked = why != nullptr;
        left += p.locked;
        if (why && p.told != why) say(VISE_LOG_WARN, "%s (%s): %s (%d), trying again", p.name.c_str(), people[p.who], why, code);
        p.told = why;
    }
    if (left && ++tries == tries_max) say(VISE_LOG_WARN, "gave up unlocking until the next switch, or until a game is loaded");
}

void VISE_CALL on_tick(void*, double dt)
{
    static double since = 0;
    static bool was = false;
    static int tries = 0;
    if ((since += dt) < every) return;
    since = 0;
    static uint64_t answered = 0;
    if (const uint64_t fresh = asked.load(std::memory_order_relaxed) & ~answered) {
        answered |= fresh;
        for (size_t i = 0; i < pieces.size(); ++i)
            if (fresh >> i & 1) say(VISE_LOG_INFO, "the game asked whether %s (%s) is for sale: yes", pieces[i].name.c_str(), people[pieces[i].who]);
    }
    const bool now = in_world();
    const bool fresh = now && !was; // a new start, or another save
    if (fresh) {
        for (Piece& p : pieces) {
            p.waiting = true;
            p.locked = p.automatic;
        }
        tries = 0;
    }
    was = now;
    if (!now) return;
    unlock_all(fresh);
    if (tries >= tries_max) return;
    int left = 0;
    for (Piece& p : pieces) {
        if (!p.waiting) continue;
        int code = 0;
        const char* why = add(p, code);
        p.waiting = why != nullptr;
        left += p.waiting;
        if (why && p.told != why) say(VISE_LOG_WARN, "%s (%s): %s (%d), trying again", p.name.c_str(), people[p.who], why, code);
        p.told = why;
    }
    if (!left) tries = tries_max;
    else if (++tries == tries_max) say(VISE_LOG_WARN, "gave up until the next time a game is loaded");
}

bool number(const char*& at, int radix, uint32_t& out)
{
    while (*at == ' ') ++at;
    char* end = nullptr;
    const unsigned long n = strtoul(at, &end, radix);
    if (end == at) return false;
    out = n, at = end;
    return true;
}

// "m|f item garment shelf-pattern price section list,list,... name", numbers in hex but the price.
bool read_line(const std::string& line, Piece& p)
{
    if (line.size() < 2 || (line[0] != 'm' && line[0] != 'f') || (line[1] != ' ' && line[1] != '+')) return false;
    p.who = line[0] == 'f';
    p.automatic = line[1] == '+';
    const char* at = line.c_str() + 1;
    if (!number(at, 16, p.item) || !number(at, 16, p.original) || !number(at, 16, p.like) || !number(at, 10, p.price) || !number(at, 16, p.section)) return false;
    for (uint32_t store; number(at, 16, store);) {
        p.stores.push_back(store);
        if (*at != ',') break;
        ++at;
    }
    if (*at++ != ' ' || p.stores.empty() || !p.item || !p.original || !p.like || !p.price || !p.section) return false;
    p.name = at;
    return !p.name.empty();
}

pack::Pack own; // the clothes in this file, if it is a pack

// From the pack, or beside the folder with this plugin: ..\mods\clothes\clothes.txt
// False: these are for another version of the game, whose tables they brought along.
bool read_pieces(const find::Version& version)
{
    std::string text = own.clothes;
    if (own.state == pack::State::none) {
        pack::Bytes b;
        if (!pack::read(own.in_root("mods/clothes/clothes.txt"), b, 0, 1 << 20)) return true;
        text.assign(b.begin(), b.end());
        if (!find::made_for(text, version)) return false;
    }
    for (size_t from = 0; from < text.size();) {
        const size_t end = (std::min)(text.find('\n', from), text.size());
        std::string line = text.substr(from, end - from);
        from = end + 1;
        while (!line.empty() && (line.back() == '\r' || line.back() == ' ')) line.pop_back();
        if (line.empty() || line[0] == '#') continue;
        Piece p{};
        if (!read_line(line, p)) say(VISE_LOG_WARN, "a line of the list was not understood: %.60s", line.c_str());
        else if (ours(p.item) >= 0) say(VISE_LOG_WARN, "%s is in the list twice", p.name.c_str());
        else if (pieces.size() == pieces_max) { say(VISE_LOG_WARN, "only the first %zu items of the list are used", pieces_max); break; }
        else pieces.insert(std::upper_bound(pieces.begin(), pieces.end(), p, [](const Piece& a, const Piece& b) { return a.item < b.item; }), std::move(p));
    }
    return true;
}

// Whether everything that is needed is in this game. It is looked for once: an early start finds it before other
// mods change the game's functions.
bool right_game(const vise_target_image_info_v1& image)
{
    auto* at = (uint8_t*)image.base_address;
    if (!at || image.image_size > UINT32_MAX) return false;
    if (base != at) base = at, places = find::places(at, image.image_size);
    return places.usable();
}

} // namespace

// VISE 0.9.10 has only vise_plugin_init. Newer ones call this one before the game and before VISE's texture plugin.
extern "C" __declspec(dllexport) void VISE_CALL vise_plugin_start_early(const vise_target_image_info_v1* image)
{
    if (image && image->size >= sizeof *image) {
        const bool right = right_game(*image);
        own.settle(right, find::version(base, image->image_size));
    }
}

VISE_PLUGIN_ENTRY(const vise_host_api_v1* h, vise_plugin_info_v1* info)
{
    if (!vise_host_compatible(h) || !info) return VISE_ERR_ABI_MISMATCH;
    host = h;
    info->size = sizeof *info;
    info->abi_major = VISE_ABI_MAJOR;
    info->abi_minor = VISE_ABI_MINOR;
    static std::string name = "Vice Clothes";
    info->name = {name.c_str(), name.size()};
    info->version = {"1.0", 3};
    info->author = {"Vice Clothes", 12};
    vise_target_image_info_v1 image{};
    image.size = sizeof image;
    if (h->target_image(h->ctx, &image) != VISE_OK || !image.base_address) {
        say(VISE_LOG_WARN, "off: the game was not recognized");
        return VISE_ERR_UNAVAILABLE;
    }
    const bool right = right_game(image);
    const find::Version version = find::version(base, image.image_size);
    if (own.settle(right, version) != pack::State::none) {
        name = own.name().substr(0, own.name().rfind('.'));
        info->name = {name.c_str(), name.size()};
    }
    for (const std::string& note : own.notes) say(own.state == pack::State::off ? VISE_LOG_WARN : VISE_LOG_INFO, "%s: %s", own.name().c_str(), note.c_str());
    if (!right) {
        say(VISE_LOG_WARN, "off: this version of the game is not known");
        return VISE_ERR_NOT_SUPPORTED;
    }
    if (own.state == pack::State::off || own.state == pack::State::later) return VISE_OK; // it said why
    if (!read_pieces(version)) {
        say(VISE_LOG_WARN, "off: the clothes were made for another version of the game. Open Vice Clothes and save one of them again");
        return VISE_OK;
    }
    if (pieces.empty()) {
        say(VISE_LOG_INFO, "loaded, no clothes made yet");
        return VISE_OK;
    }
    const vise_status_t r = h->register_tick(h->ctx, on_tick, nullptr, &tick);
    if (r != VISE_OK) return r;
    const bool sold = hook(places.known, (void*)known, (void**)&known_original, hooks[0], "the clothes may not be for sale")
        && hook(places.allowed, (void*)allowed, (void**)&allowed_original, hooks[1], "the clothes may not be for sale");
    hook(places.stock, (void*)stock, (void**)&stock_original, hooks[2], "every clothes store sells the clothes");
    say(VISE_LOG_INFO, "loaded, %zu items%s", pieces.size(), sold ? ", they can be bought" : "");
    return VISE_OK;
}

VISE_PLUGIN_SHUTDOWN(const vise_host_api_v1* h)
{
    if (vise_handle_valid(tick)) h->unregister_tick(h->ctx, tick);
    for (vise_handle_t& k : hooks) if (vise_handle_valid(k)) h->unregister_hook(h->ctx, k);
}

BOOL APIENTRY DllMain(HMODULE, DWORD, LPVOID) { return TRUE; }
