/*
 * ViseLoader - starts the VISE script runtime (vise_core.dll) from the runner's mods folder.
 * <runner>\mods\ViseLoader.dll starts <runner>\bin\vise_core.dll, or <runner>\vise_core.dll where there is no such folder.
 *
 * VISE normally starts from its own bin\xinput1_4.dll proxy. ViceHook's installer replaces
 * that file with its own loader, so VISE (and every .luau script in bin\scripts) stops
 * loading. larp loads every DLL in mods\ at startup, so this DLL does the one thing the
 * old proxy did for VISE: load bin\vise_core.dll and call vise_core_bootstrap(<bin dir>).
 *
 * Build (x64 Native Tools prompt):
 *   cl /nologo /LD /O2 /W3 /GS vise_loader.c /Fe:ViseLoader.dll
 * Install: copy ViseLoader.dll to <larp>\mods\ViseLoader.dll
 * Log:     <larp>\mods\ViseLoader.log
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdarg.h>
#include <stdio.h>
#include <wchar.h>

typedef int (*vise_bootstrap_fn)(const wchar_t *root_dir);

static HMODULE g_self;

static void log_line(const wchar_t *mods_dir, const wchar_t *fmt, ...)
{
    wchar_t path[MAX_PATH * 2];
    wchar_t msg[1024];
    char utf8[3072];
    va_list ap;
    HANDLE h;
    DWORD written;
    int n;

    va_start(ap, fmt);
    _vsnwprintf_s(msg, 1024, _TRUNCATE, fmt, ap);
    va_end(ap);

    _snwprintf_s(path, MAX_PATH * 2, _TRUNCATE, L"%ls\\ViseLoader.log", mods_dir);
    h = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, NULL, CREATE_ALWAYS,
                    FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE)
        return;
    n = WideCharToMultiByte(CP_UTF8, 0, msg, -1, utf8, sizeof(utf8) - 2, NULL, NULL);
    if (n > 0) {
        utf8[n - 1] = '\r';
        utf8[n] = '\n';
        WriteFile(h, utf8, (DWORD)n + 1, &written, NULL);
    }
    CloseHandle(h);
}

static DWORD WINAPI bootstrap_thread(LPVOID unused)
{
    wchar_t mods_dir[MAX_PATH * 2];
    wchar_t bin_dir[MAX_PATH * 2];
    wchar_t core[MAX_PATH * 2];
    wchar_t *slash;
    HMODULE vise;
    vise_bootstrap_fn boot;
    DWORD len;
    int rc;

    (void)unused;

    len = GetModuleFileNameW(g_self, mods_dir, MAX_PATH * 2);
    if (len == 0 || len >= MAX_PATH * 2)
        return 0;
    slash = wcsrchr(mods_dir, L'\\');
    if (!slash)
        return 0;
    *slash = 0; /* <larp>\mods */

    wcscpy_s(bin_dir, MAX_PATH * 2, mods_dir);
    slash = wcsrchr(bin_dir, L'\\');
    if (!slash) {
        log_line(mods_dir, L"cannot find larp's folder from %ls", mods_dir);
        return 0;
    }
    *slash = 0; /* <larp> */
    /* VISE is in bin, or beside the program itself. */
    _snwprintf_s(core, MAX_PATH * 2, _TRUNCATE, L"%ls\\bin\\vise_core.dll", bin_dir);
    if (GetFileAttributesW(core) != INVALID_FILE_ATTRIBUTES)
        wcscat_s(bin_dir, MAX_PATH * 2, L"\\bin");
    _snwprintf_s(core, MAX_PATH * 2, _TRUNCATE, L"%ls\\vise_core.dll", bin_dir);

    if (GetFileAttributesW(core) == INVALID_FILE_ATTRIBUTES) {
        log_line(mods_dir, L"VISE is not installed (%ls not found): nothing to do", core);
        return 0;
    }
    if (GetModuleHandleW(L"vise_core.dll")) {
        /* VISE's own xinput proxy is back and already started it. */
        log_line(mods_dir, L"vise_core.dll is already loaded: nothing to do");
        return 0;
    }

    vise = LoadLibraryExW(core, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!vise) {
        log_line(mods_dir, L"could not load %ls (error %lu)", core, GetLastError());
        return 0;
    }
    boot = (vise_bootstrap_fn)GetProcAddress(vise, "vise_core_bootstrap");
    if (!boot) {
        log_line(mods_dir, L"%ls has no vise_core_bootstrap export", core);
        return 0;
    }
    rc = boot(bin_dir);
    log_line(mods_dir, L"started VISE from %ls (vise_core_bootstrap returned %d)", bin_dir, rc);
    return 0;
}

BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID reserved)
{
    (void)reserved;
    if (reason == DLL_PROCESS_ATTACH) {
        HMODULE pinned;
        HANDLE t;
        g_self = (HMODULE)inst;
        DisableThreadLibraryCalls(inst);
        /* Stay loaded: the bootstrap thread runs code from this module. */
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                           (LPCWSTR)&bootstrap_thread, &pinned);
        t = CreateThread(NULL, 0, bootstrap_thread, NULL, 0, NULL);
        if (t)
            CloseHandle(t);
    }
    return TRUE;
}
