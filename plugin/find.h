// Finds the few places in the game's program that the plugin needs, at each start. No address is written down
// anywhere: a function is recognized by its shape, the checksum of its code without the parts that are addresses.
// Those move with every version of the game, the rest does not. What it finds has to be the only one of its shape.
#pragma once
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <iterator>
#include <string>
#include <vector>

namespace find {

struct Shape {
    uint32_t from, size; // which bytes of the function; what comes before may be another mod's
    uint64_t gaps;       // bit per byte: part of an address, left out
    uint32_t start;      // of the first four bytes, to be quick
    uint64_t sum;
};

struct Places { // all as distances from the start of the program, 0 for not found
    uint32_t clothing, items, known, allowed, stock; // functions
    uint32_t clothing_global, items_global;          // where two of them have their data
    bool usable() const { return clothing && items && clothing_global && items_global; }
};

inline uint32_t mix(const uint8_t* at) { uint32_t n; memcpy(&n, at, 4); return (uint32_t)(n * 0x9E3779B97F4A7C15ull >> 32); }

inline uint64_t sum(const uint8_t* at, uint32_t size, uint64_t gaps)
{
    uint64_t s = 0xCBF29CE484222325; // FNV-1a
    for (uint32_t i = 0; i < size; ++i) if (!(gaps >> i & 1)) s = (s ^ at[i]) * 0x100000001B3;
    return s;
}

constexpr uint64_t gap(uint32_t at) { return 15ull << at; }

enum Which { CLOTHING, ITEMS, KNOWN, ALLOWED, STOCK, ASKS_CLOTHING, ASKS_ITEMS };
constexpr Shape shapes[] = {
    {0x00, 22, gap(13) | gap(18), 0xA66FEC6A, 0xD75621D673E22271}, // CLOTHING
    {0x2C, 48, 0, 0x0D3DF260, 0x6522E386A42C883B}, // ITEMS
    {0x00, 12, 0, 0x024098B3, 0x77A4FF0041AE2E7B}, // KNOWN
    {0x00, 44, gap(15), 0x317D7072, 0xB687FE6D7D14D5EC}, // ALLOWED
    {0x00, 60, gap(17) | gap(25) | gap(54), 0x294FD904, 0x0992D53F552C315D}, // STOCK
    {0x00, 43, gap(16), 0x294FD904, 0xB256638107BF52F0}, // ASKS_CLOTHING
    {0x00, 56, gap(13) | gap(18), 0x0C23DD9E, 0x73A6926D21B1FCDF}, // ASKS_ITEMS
};
constexpr uint32_t clothing_data = 13, asks_clothing_call = 16, asks_items_data = 13, asks_items_call = 18; // addresses in them

struct Image { const uint8_t* base; uint32_t size; };

// Where the four bytes at `at` lead: they count from behind themselves.
inline uint32_t leads(const Image& g, uint32_t at)
{
    int32_t by; memcpy(&by, g.base + at, 4);
    const int64_t to = (int64_t)at + 4 + by;
    return to > 0 && to < g.size ? (uint32_t)to : 0;
}

inline void look(const Image& g, uint32_t from, uint32_t to, std::vector<uint32_t> (&out)[std::size(shapes)])
{
    __try {
        for (uint32_t at = (from + 15) & ~15u; at + 4 <= to; at += 16) {
            const uint32_t behind = at + shapes[ITEMS].from, here = mix(g.base + at), later = behind + 4 <= to ? mix(g.base + behind) : 0;
            for (uint32_t k = 0; k < std::size(shapes); ++k) {
                const Shape& s = shapes[k];
                if ((s.from ? later : here) == s.start && at + s.from + s.size <= to && sum(g.base + at + s.from, s.size, s.gaps) == s.sum) out[k].push_back(at);
            }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) {
    }
}

inline Places places(const uint8_t* base, uint64_t size)
{
    const Image g{base, (uint32_t)size};
    std::vector<uint32_t> found[std::size(shapes)];
    MEMORY_BASIC_INFORMATION m{};
    uint32_t from = 0, to = 0; // code that hangs together
    for (uint64_t at = 0; at <= size; at = (uint64_t)((uint8_t*)m.BaseAddress - base) + m.RegionSize) {
        const bool more = at < size && VirtualQuery(base + at, &m, sizeof m) == sizeof m;
        const bool code = more && m.State == MEM_COMMIT && !(m.Protect & PAGE_GUARD) && (m.Protect & (PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY));
        if (!code || at != to) { if (to > from) look(g, from, to, found); from = to = (uint32_t)at; }
        if (!more) break;
        if (code) to = (uint32_t)(std::min<uint64_t>)(size, (uint64_t)((uint8_t*)m.BaseAddress - base) + m.RegionSize);
    }
    const auto only = [&](Which k) { return found[k].size() == 1 ? found[k][0] : 0; };
    Places p{};
    p.items = only(ITEMS), p.known = only(KNOWN), p.allowed = only(ALLOWED), p.stock = only(STOCK);
    // Some functions look alike but for their data. Who asks them tells which it is.
    if (const uint32_t asks = only(ASKS_CLOTHING))
        for (uint32_t at : found[CLOTHING]) if (leads(g, asks + asks_clothing_call) == at) p.clothing = at;
    if (p.clothing) p.clothing_global = leads(g, p.clothing + clothing_data);
    if (const uint32_t asks = only(ASKS_ITEMS); asks && p.items && leads(g, asks + asks_items_call) == p.items) p.items_global = leads(g, asks + asks_items_data);
    return p;
}

// Which game this is: when its program was made and how large it is. Vice Clothes writes the same into the list
// of the clothes, as their tables are those of one version. Without a readable head only the size counts.
struct Version { uint32_t made, size; };
inline Version version(const uint8_t* base, uint64_t size)
{
    Version v{0, (uint32_t)size};
    __try {
        uint32_t head; memcpy(&head, base + 0x3C, 4);
        if (base[0] == 'M' && base[1] == 'Z' && head < 0x1000 && !memcmp(base + head, "PE\0", 4)) memcpy(&v.made, base + head + 8, 4), memcpy(&v.size, base + head + 0x50, 4);
    } __except (EXCEPTION_EXECUTE_HANDLER) {
    }
    return v;
}

// "# game 01234567-89ABCDEF" in the list. A list from before has no such line, and is taken as it is.
inline bool made_for(const std::string& list, const Version& v)
{
    const size_t at = list.find("# game ");
    unsigned made = 0, size = 0;
    if (at == std::string::npos || (at && list[at - 1] != '\n') || sscanf_s(list.c_str() + at + 7, "%8x-%8x", &made, &size) != 2) return true;
    return size == v.size && (!v.made || made == v.made);
}

} // namespace find
