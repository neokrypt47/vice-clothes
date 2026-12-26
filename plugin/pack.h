// A plugin that brings its own clothes: behind the program part of the .asi is a ZIP, which is a .clothing file
// (Vice Clothes can import the .asi) with the finished files besides:
//   pack/clothes.txt   the items, as in mods\clothes\clothes.txt
//   pack/files.txt     "sha256 path" of each file that has to be below the runner's folder
//   pack/<path>        these files
// VISE's own plugins read the files from mods\textures and mods\platform, so they are put there at the start,
// before those plugins look. mods\clothes\pack.txt says which they are and whose.
#pragma once
#include <windows.h>
#include <bcrypt.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#pragma comment(lib, "bcrypt.lib")

namespace pack {

using Bytes = std::vector<uint8_t>;

inline std::wstring wide(const std::string& s)
{
    std::wstring w(MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), (int)w.size());
    return w;
}
inline std::string narrow(const std::wstring& w)
{
    std::string s(WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), s.data(), (int)s.size(), nullptr, nullptr);
    return s;
}
inline bool is_file(const std::wstring& p) { const DWORD a = GetFileAttributesW(p.c_str()); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }
inline bool is_dir(const std::wstring& p) { const DWORD a = GetFileAttributesW(p.c_str()); return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY); }

// `from` counts from the end if it is negative.
inline bool read(const std::wstring& path, Bytes& out, int64_t from = 0, uint64_t most = 1ull << 28)
{
    HANDLE f = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
    if (f == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER size{}, at{};
    bool ok = GetFileSizeEx(f, &size) != 0;
    at.QuadPart = from < 0 ? (std::max)(0ll, size.QuadPart + from) : from;
    ok = ok && at.QuadPart <= size.QuadPart && SetFilePointerEx(f, at, nullptr, FILE_BEGIN);
    const uint64_t n = ok ? (std::min)(most, (uint64_t)(size.QuadPart - at.QuadPart)) : 0;
    if (from >= 0 && most == 1ull << 28 && size.QuadPart - at.QuadPart > (int64_t)most) ok = false;
    out.resize((size_t)n);
    DWORD got = 0;
    ok = ok && ReadFile(f, out.data(), (DWORD)n, &got, nullptr) && got == n;
    CloseHandle(f);
    return ok;
}

inline std::string sha(const Bytes& b)
{
    uint8_t h[32]{};
    if (BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, (PUCHAR)b.data(), (ULONG)b.size(), h, sizeof h) != 0) return {};
    std::string s;
    for (uint8_t c : h) s += "0123456789abcdef"[c >> 4], s += "0123456789abcdef"[c & 15];
    return s;
}

// ---- ZIP ----

struct Bits { const uint8_t* p; size_t n, at = 0; uint32_t hold = 0; int have = 0; bool bad = false;
    uint32_t take(int k) { while (have < k) { if (at >= n) { bad = true; return 0; } hold |= (uint32_t)p[at++] << have; have += 8; }
        const uint32_t v = hold & ((1u << k) - 1); hold >>= k; have -= k; return v; } };

struct Codes { uint16_t count[16]{}, sign[288]{};
    bool make(const uint8_t* len, int n)
    {
        memset(count, 0, sizeof count);
        for (int i = 0; i < n; ++i) ++count[len[i]];
        count[0] = 0;
        int left = 1;
        for (int i = 1; i < 16; ++i) if ((left = left * 2 - count[i]) < 0) return false;
        uint16_t at[16]{};
        for (int i = 1; i < 15; ++i) at[i + 1] = at[i] + count[i];
        for (int i = 0; i < n; ++i) if (len[i]) sign[at[len[i]]++] = (uint16_t)i;
        return true;
    }
    int read(Bits& b) const
    {
        int code = 0, first = 0, index = 0;
        for (int i = 1; i < 16; ++i) {
            code |= (int)b.take(1);
            if (b.bad) return -1;
            if (code - count[i] < first) return sign[index + (code - first)];
            index += count[i], first = (first + count[i]) << 1, code <<= 1;
        }
        return -1;
    } };

// Deflate, into exactly `size` bytes.
inline bool inflate(const uint8_t* in, size_t n, size_t size, Bytes& out)
{
    static constexpr uint16_t len0[] = {3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258};
    static constexpr uint8_t len1[] = {0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0};
    static constexpr uint16_t far0[] = {1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577};
    static constexpr uint8_t far1[] = {0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
    static constexpr uint8_t order[] = {16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
    Bits b{in, n};
    out.clear();
    out.reserve(size);
    for (bool last = false; !last;) {
        last = b.take(1);
        const uint32_t kind = b.take(2);
        if (b.bad || kind == 3) return false;
        if (kind == 0) {
            b.hold = 0, b.have = 0;
            if (n - b.at < 4) return false;
            const size_t k = in[b.at] | in[b.at + 1] << 8, not_k = in[b.at + 2] | in[b.at + 3] << 8;
            b.at += 4;
            if ((k ^ not_k) != 0xFFFF || n - b.at < k || size - out.size() < k) return false;
            out.insert(out.end(), in + b.at, in + b.at + k);
            b.at += k;
            continue;
        }
        uint8_t len[320]{};
        Codes lit, dist;
        if (kind == 1) {
            memset(len, 8, 144), memset(len + 144, 9, 112), memset(len + 256, 7, 24), memset(len + 280, 8, 8);
            lit.make(len, 288);
            memset(len, 5, 30);
            dist.make(len, 30);
        } else {
            const int lits = b.take(5) + 257, dists = b.take(5) + 1, codes = b.take(4) + 4;
            if (b.bad || lits > 286 || dists > 30) return false;
            for (int i = 0; i < codes; ++i) len[order[i]] = (uint8_t)b.take(3);
            Codes c;
            if (!c.make(len, 19)) return false;
            memset(len, 0, sizeof len);
            for (int i = 0; i < lits + dists;) {
                const int s = c.read(b);
                if (s < 0) return false;
                if (s < 16) { len[i++] = (uint8_t)s; continue; }
                if (s == 16 && !i) return false;
                const uint8_t v = s == 16 ? len[i - 1] : 0;
                const int k = s == 16 ? 3 + b.take(2) : s == 17 ? 3 + b.take(3) : 11 + b.take(7);
                if (b.bad || i + k > lits + dists) return false;
                memset(len + i, v, k), i += k;
            }
            if (!len[256] || !lit.make(len, lits) || !dist.make(len + lits, dists)) return false;
        }
        for (;;) {
            int s = lit.read(b);
            if (s < 0) return false;
            if (s < 256) { if (out.size() >= size) return false; out.push_back((uint8_t)s); continue; }
            if (s == 256) break;
            if ((s -= 257) >= 29) return false;
            const size_t k = len0[s] + b.take(len1[s]);
            const int d = dist.read(b);
            if (d < 0 || d >= 30) return false;
            const size_t back = far0[d] + b.take(far1[d]);
            if (b.bad || back > out.size() || size - out.size() < k) return false;
            for (size_t i = 0; i < k; ++i) out.push_back(out[out.size() - back]);
        }
    }
    return out.size() == size;
}

struct Zip {
    struct Entry { uint64_t at; uint32_t packed, size, method; };
    std::wstring path;
    uint64_t start = 0;
    std::map<std::string, Entry> all;

    static uint32_t u32(const uint8_t* p) { uint32_t v; memcpy(&v, p, 4); return v; }
    static uint32_t u16(const uint8_t* p) { return p[0] | p[1] << 8; }

    // False: there is no ZIP at the end of this file.
    bool open(const std::wstring& file)
    {
        path = file;
        Bytes b;
        WIN32_FILE_ATTRIBUTE_DATA info{};
        if (!GetFileAttributesExW(file.c_str(), GetFileExInfoStandard, &info) || !read(file, b, -22, 22) || b.size() != 22 || u32(b.data()) != 0x06054B50) return false;
        const uint64_t size = (uint64_t)info.nFileSizeHigh << 32 | info.nFileSizeLow;
        const uint32_t n = u16(&b[10]), list = u32(&b[12]), at = u32(&b[16]);
        if (size < 22ull + list + at) return false;
        start = size - 22 - list - at; // 0 if the places in it count from the start of the file
        if (!read(file, b, (int64_t)(start + at), list) || b.size() != list) return false;
        size_t p = 0;
        for (uint32_t i = 0; i < n; ++i) {
            if (list - p < 46 || u32(&b[p]) != 0x02014B50) return false;
            const size_t name = u16(&b[p + 28]), rest = u16(&b[p + 30]) + u16(&b[p + 32]);
            if (list - p < 46 + name + rest) return false;
            all[std::string((char*)&b[p + 46], name)] = {start + u32(&b[p + 42]), u32(&b[p + 20]), u32(&b[p + 24]), u16(&b[p + 10])};
            p += 46 + name + rest;
        }
        return true;
    }

    bool get(const std::string& name, Bytes& out) const
    {
        const auto e = all.find(name);
        Bytes b;
        if (e == all.end() || e->second.size > 1u << 28 || !read(path, b, (int64_t)e->second.at, 30) || b.size() != 30 || u32(b.data()) != 0x04034B50) return false;
        const uint64_t at = e->second.at + 30 + u16(&b[26]) + u16(&b[28]);
        if (!read(path, b, (int64_t)at, e->second.packed) || b.size() != e->second.packed) return false;
        if (e->second.method == 0) { out = std::move(b); return out.size() == e->second.size; }
        return e->second.method == 8 && inflate(b.data(), b.size(), e->second.size, out);
    }
};

// ---- the files ----

using Files = std::multimap<std::string, std::string>; // path -> sha256, more than one while files are exchanged

// Lines "sha256 path". Only places the clothes use: this decides what is written and deleted.
inline bool allowed(const std::string& path)
{
    if (path.rfind("mods/textures/", 0) && path.rfind("mods/platform/", 0)) return false;
    return path.size() < 200 && path.find("..") == std::string::npos && path.find("//") == std::string::npos
        && std::all_of(path.begin(), path.end(), [](unsigned char c) { return isalnum(c) || strchr("/._-", c); });
}
inline Files lines(const std::string& text)
{
    Files files;
    for (size_t from = 0; from < text.size();) {
        const size_t end = (std::min)(text.find('\n', from), text.size());
        std::string line = text.substr(from, end - from);
        from = end + 1;
        while (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.size() > 65 && line[64] == ' ' && line.find_first_not_of("0123456789abcdef") == 64 && allowed(line.substr(65))) files.emplace(line.substr(65), line.substr(0, 64));
    }
    return files;
}

// Calls `with` for the folders or the files in a folder, as long as it says yes.
template <class F> void each(const std::wstring& dir, bool folders, F with)
{
    WIN32_FIND_DATAW f;
    HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &f);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (f.cFileName[0] != L'.' && folders == !!(f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && !with(dir + L"\\" + f.cFileName)) break;
    } while (FindNextFileW(h, &f));
    FindClose(h);
}

enum class State {
    none,  // no clothes in here
    ready,
    later, // everything is there from the next start on
    off,
};

struct Pack {
    std::wstring self, plugins, root; // the .asi, its folder, the runner's
    std::string clothes;              // the items
    std::vector<std::string> notes;   // for the log, which is not there yet at the early start
    State state = State::none;
    bool done = false;

    std::wstring in_root(const std::string& path) const
    {
        std::wstring p = root + L"\\" + wide(path);
        std::replace(p.begin(), p.end(), L'/', L'\\');
        return p;
    }
    std::string on_disk(const std::string& path) const { Bytes b; return read(in_root(path), b) ? sha(b) : std::string(); }
    std::string name() const { return narrow(self.substr(self.find_last_of(L'\\') + 1)); }

    // Whole or not at all: a file that was cut off would stop the game.
    bool write(const std::string& path, const Bytes& b) const
    {
        const std::wstring to = in_root(path), side = to + L".clothes-new";
        for (size_t i = root.size() + 1; (i = to.find(L'\\', i)) != std::wstring::npos; ++i) CreateDirectoryW(to.substr(0, i).c_str(), nullptr);
        HANDLE f = CreateFileW(side.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
        if (f == INVALID_HANDLE_VALUE) return false;
        DWORD put = 0;
        const bool ok = WriteFile(f, b.data(), (DWORD)b.size(), &put, nullptr) && put == b.size() && FlushFileBuffers(f);
        CloseHandle(f);
        if (ok && MoveFileExW(side.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING)) return true;
        DeleteFileW(side.c_str());
        return false;
    }

    State stop(const char* why) { notes.push_back(std::string("off: ") + why); return state = State::off; }

    void find()
    {
        HMODULE h = nullptr;
        wchar_t path[1024];
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCWSTR)&allowed, &h);
        const DWORD n = GetModuleFileNameW(h, path, 1024);
        if (!n || n >= 1024) return;
        self.assign(path, n);
        std::replace(self.begin(), self.end(), L'/', L'\\');
        plugins = self.substr(0, self.find_last_of(L'\\'));
        // With its plugin watch on, VISE runs a copy: plugins\.vise-hot\<name>.<number>.<process>.asi
        if (const size_t cut = plugins.find_last_of(L'\\'); !_wcsicmp(plugins.c_str() + cut + 1, L".vise-hot")) {
            std::wstring file = self.substr(plugins.size() + 1, self.rfind(L'.') - plugins.size() - 1);
            for (int i = 0; i < 2; ++i) file = file.substr(0, file.rfind(L'.'));
            plugins.resize(cut);
            self = plugins + L"\\" + file + L".asi";
        }
        root = plugins.substr(0, plugins.find_last_of(L'\\'));
    }

    static constexpr const char* note = "mods/clothes/pack.txt";
    void leave_note(const Files& files) const
    {
        std::string text = "# The files of a clothes pack. When its .asi is gone, they can be deleted.\nfrom " + name() + "\n";
        for (auto& [path, hash] : files) text += hash + " " + path + "\n";
        write(note, Bytes(text.begin(), text.end()));
    }

    // The first start in a folder writes the files, each later one only looks whether they are still right.
    State settle(bool right_game, const find::Version& version)
    {
        if (done) return state;
        done = true;
        find();
        Zip zip;
        Bytes b;
        if (self.empty()) return state = State::none;
        if (!zip.open(self) || !zip.get("pack/clothes.txt", b)) {
            // The clothes are in the folder. Their prints need the game's folder just the same.
            find_game();
            return state = State::none;
        }
        clothes.assign(b.begin(), b.end());
        if (!zip.get("pack/files.txt", b)) return stop("this file is damaged");
        const Files want = lines(std::string(b.begin(), b.end()));
        if (want.empty()) return stop("this file is damaged");

        std::string text, owner;
        if (read(in_root(note), b, 0, 1 << 20)) text.assign(b.begin(), b.end());
        Files had = lines(text);
        if (const size_t at = text.find("\nfrom "); at != std::string::npos) owner = text.substr(at + 6, text.find_first_of("\r\n", at + 6) - at - 6);
        const bool mine = !_wcsicmp(wide(owner).c_str(), wide(name()).c_str());
        if (!owner.empty() && !mine && owner.find_first_of("/\\:") == std::string::npos && is_file(plugins + L"\\" + wide(owner))) {
            notes.push_back("off: " + owner + " is in use here already, and there can be one clothes pack at a time. Import both in Vice Clothes and export them as one");
            return state = State::off;
        }
        if (!right_game || !find::made_for(clothes, version)) {
            // The tables are those of one version of the game. Another one must not get them.
            for (auto& [path, hash] : had) if (on_disk(path) == hash) DeleteFileW(in_root(path).c_str());
            if (!had.empty()) DeleteFileW(in_root(note).c_str());
            return stop("made for another version of the game, so its files were taken away");
        }
        Bytes made;
        if (read(in_root("mods/clothes/clothes.txt"), made, 0, 1 << 20)) {
            const std::string own(made.begin(), made.end());
            if (own.rfind("m ", 0) == 0 || own.rfind("f ", 0) == 0 || own.find("\nm ") != std::string::npos || own.find("\nf ") != std::string::npos)
                return stop("this folder has clothes from Vice Clothes. Import this file there instead");
        }
        Files missing;
        for (auto& [path, hash] : want) {
            const std::string there = on_disk(path);
            if (there == hash) continue;
            const auto known = had.equal_range(path);
            if (!there.empty() && std::none_of(known.first, known.second, [&](auto& f) { return f.second == there; })) {
                notes.push_back("off: another mod has its own " + path + ", and both cannot work together");
                return state = State::off;
            }
            missing.emplace(path, hash);
        }
        Files gone;
        for (auto& [path, hash] : had) if (!want.count(path)) gone.emplace(path, hash);
        if (!missing.empty() || !gone.empty() || !mine) {
            // Both the old and the new ones are known from here on, so a start that stops halfway is put right by the next.
            std::map<std::string, Bytes> ready;
            for (auto& [path, hash] : missing) {
                if (!zip.get("pack/" + path, b) || sha(b) != hash) return stop("this file is damaged");
                ready[path] = std::move(b);
            }
            Files both = had;
            both.insert(want.begin(), want.end());
            leave_note(both);
            for (auto& [path, hash] : gone) if (on_disk(path) == hash) DeleteFileW(in_root(path).c_str());
            for (auto& [path, bytes] : ready) if (!write(path, bytes)) {
                notes.push_back("off: could not write " + path);
                return state = State::off;
            }
            leave_note(want);
            if (!ready.empty()) notes.push_back("put " + std::to_string(ready.size()) + " files into mods");
        }
        find_game();
        for (const wchar_t* need : {L"\\vise-textures.asi", L"\\vise-vfs.asi"})
            if (!is_file(plugins + need)) return stop("VISE's plugins vise-textures.asi and vise-vfs.asi are needed, and one of them is not in this folder");
        // Plugins start in the order of their names, and VISE's have to find the files.
        if (!missing.empty() && self.substr(plugins.size() + 1) > L"vise-textures.asi") {
            notes.push_back("the clothes are there from the next start of the game on");
            return state = State::later;
        }
        return state = State::ready;
    }

    // vise-textures reads the game's own textures, too, and does not know where every runner has the game.
    void find_game()
    {
        // Its texture stores are two folders below "data".
        const auto good = [](const std::wstring& dir) {
            bool found = false;
            if (dir.size() < 3) return false;
            each(dir + L"\\data", true, [&](const std::wstring& above) {
                each(above, true, [&](const std::wstring& one) { each(one, false, [&](const std::wstring& file) { found |= file.size() > 5 && !_wcsicmp(file.c_str() + file.size() - 5, L".ttpf"); return !found; }); return !found; });
                return !found;
            });
            return found;
        };
        wchar_t set[1024];
        const DWORD n = GetEnvironmentVariableW(L"VISE_GAME_DIR", set, 1024);
        if (n && n < 1024 && good(set)) return;
        const std::wstring above = root.substr(0, root.find_last_of(L'\\'));
        std::vector<std::wstring> dirs;
        const auto quoted = [&](const std::wstring& file, const char* key) {
            Bytes b;
            if (!read(file, b, 0, 4 << 20)) return;
            const std::string text(b.begin(), b.end());
            for (size_t at = 0; (at = text.find(key, at)) != std::string::npos; at += strlen(key)) {
                size_t p = text.find_first_of("\"'\n", at + strlen(key));
                if (p == std::string::npos || text[p] == '\n') continue;
                const char mark = text[p++];
                std::string value;
                for (; p < text.size() && text[p] != mark && text[p] != '\n'; ++p) {
                    if (mark == '"' && text[p] == '\\' && p + 1 < text.size()) ++p;
                    value += text[p];
                }
                std::wstring dir = wide(value);
                std::replace(dir.begin(), dir.end(), L'/', L'\\');
                while (!dir.empty() && dir.back() == L'\\') dir.pop_back();
                dirs.push_back(dir);
            }
        };
        quoted(root + L"\\launcher-config.json", "\"gameDir\":"); // A runner that has everything in one folder.
        quoted(above + L"\\lmb.toml", "game_dir");                 // LarpMoreBetter
        dirs.insert(dirs.end(), {root + L"\\game", root, above + L"\\game", above});
        wchar_t data[1024];
        const DWORD m = GetEnvironmentVariableW(L"APPDATA", data, 1024);
        if (m && m < 1024) quoted(std::wstring(data) + L"\\app.skuza.vodka\\launcher-config.json", "\"gameDir\":");
        for (const std::wstring& dir : dirs) if (good(dir)) { SetEnvironmentVariableW(L"VISE_GAME_DIR", dir.c_str()); return; }
        notes.push_back("the game's folder was not found, so the prints may be missing. Set VISE_GAME_DIR to it");
    }
};

} // namespace pack
