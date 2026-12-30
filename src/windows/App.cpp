#include "App.h"

#include "ContextMenu.h"
#include "Editor.h"
#include "DeckUrl.h"
#include "WebViewStart.h"
#include "Platform.h"
#include "core/SlideCore.h"
#include "core/Links.h"
#include "leanslides-version.h"
#include "resource.h"

#include <WebView2EnvironmentOptions.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <shobjidl.h>

#include <algorithm>
#include <climits>
#include <cwctype>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <utility>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Make;

#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "shlwapi.lib")

namespace leanslides::windows_host {
namespace {

constexpr wchar_t kAppHost[] = L"app.leanslides.invalid";
constexpr wchar_t kAppOrigin[] = L"https://app.leanslides.invalid/";
constexpr wchar_t kReaderUrl[] = L"https://app.leanslides.invalid/reader.html";
// The whole app origin is answered by the host through WebResourceRequested:
// reader assets from the assets directory and the active tab's deck from
// memory under /deck/. A WebView2 folder mapping cannot be used for the
// assets, because a mapped host answers every path from disk and a missing
// file (such as /deck/...) fails before WebResourceRequested is consulted.
constexpr wchar_t kAppFilter[] = L"https://app.leanslides.invalid/*";
constexpr char kAppOriginUtf8[] = "https://app.leanslides.invalid/";
// The first slide waits for the preset shapes, which reader.js asks for. This
// has them asked for with the scripts. It is a header and not a line of
// reader.html because WebKit does not use such a preload and asks twice.
constexpr wchar_t kReaderPreload[] = L"\r\nLink: </presets.json>; rel=preload; as=fetch; crossorigin=anonymous";
constexpr ULONGLONG kMaximumAssetBytes = 64ull * 1024ull * 1024ull;
constexpr wchar_t kSettingsKey[] = L"Software\\LeanSlides";

// Browser arguments, copied from LeanDoc, where they were measured on Word
// documents; LeanSlides has not re-measured them yet. A static slide needs
// no GPU rasterization, and the network service can run in
// the browser process because the reader's CSP leaves it only LeanSlides's own
// origin, which the host answers itself. LEANSLIDES_BROWSER_PROFILE selects a
// profile for measurement only: "gpu" keeps the GPU, "plain" passes no
// arguments. Every LeanSlides process on one profile folder must use the same
// arguments, so a measurement waits for the previous run to exit.
constexpr wchar_t kBrowserArguments[] =
    L"--disable-background-networking --disable-component-update "
    L"--disable-sync --no-first-run --disk-cache-size=1048576 "
    L"--media-cache-size=1048576 --disable-gpu --disable-software-rasterizer "
    L"--enable-features=NetworkServiceInProcess2";
constexpr wchar_t kBrowserArgumentsWithGpu[] =
    L"--disable-background-networking --disable-component-update "
    L"--disable-sync --no-first-run --disk-cache-size=1048576 "
    L"--media-cache-size=1048576 --enable-features=NetworkServiceInProcess2";

bool EqualsInsensitive(std::wstring_view value, std::wstring_view expected) {
    return value.size() == expected.size() &&
           CompareStringOrdinal(value.data(), static_cast<int>(value.size()), expected.data(),
                                static_cast<int>(expected.size()), TRUE) == CSTR_EQUAL;
}

bool StartsWithInsensitive(std::wstring_view value, std::wstring_view prefix) {
    if (value.size() < prefix.size()) {
        return false;
    }
    for (std::size_t index = 0; index < prefix.size(); ++index) {
        if (std::towlower(value[index]) != std::towlower(prefix[index])) {
            return false;
        }
    }
    return true;
}

bool SamePath(const std::wstring& left, const std::wstring& right) {
    return CompareStringOrdinal(
               left.c_str(), static_cast<int>(left.size()),
               right.c_str(), static_cast<int>(right.size()), TRUE) == CSTR_EQUAL;
}

std::wstring EnvironmentValue(const wchar_t* name) {
    const DWORD required = GetEnvironmentVariableW(name, nullptr, 0);
    if (required == 0) {
        return {};
    }
    std::wstring value(required, L'\0');
    const DWORD written = GetEnvironmentVariableW(name, value.data(), required);
    value.resize(written < required ? written : 0);
    return value;
}

bool SystemUsesDarkApps() {
    DWORD lightTheme = 1;
    DWORD size = sizeof(lightTheme);
    const LSTATUS status = RegGetValueW(
        HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &lightTheme, &size);
    return status == ERROR_SUCCESS && lightTheme == 0;
}

void AppendJson(std::string& json, std::wstring_view value) {
    core::AppendJsonString(json, WideToUtf8(value));
}

// The decoded asset path below the app origin, or empty when the request is
// not a plain asset path: only letters, digits, '.', '_', '-', and '/' are
// allowed, without empty, "." or ".." segments.
std::string AssetPath(const std::string& uri) {
    if (uri.size() > 512 || uri.rfind(kAppOriginUtf8, 0) != 0) {
        return {};
    }
    std::string path = uri.substr(sizeof(kAppOriginUtf8) - 1);
    const std::size_t end = path.find_first_of("?#");
    if (end != std::string::npos) {
        path.resize(end);
    }
    if (path.empty() || path.rfind("deck/", 0) == 0) {
        return {};
    }
    for (const char character : path) {
        const bool allowed = (character >= 'a' && character <= 'z') ||
                             (character >= 'A' && character <= 'Z') ||
                             (character >= '0' && character <= '9') || character == '.' ||
                             character == '_' || character == '-' || character == '/';
        if (!allowed) {
            return {};
        }
    }
    std::size_t start = 0;
    while (start <= path.size()) {
        const std::size_t slash = path.find('/', start);
        const std::string_view segment = std::string_view(path).substr(
            start, slash == std::string::npos ? std::string::npos : slash - start);
        if (segment.empty() || segment == "." || segment == "..") {
            return {};
        }
        if (slash == std::string::npos) {
            break;
        }
        start = slash + 1;
    }
    return path;
}

const wchar_t* AssetContentType(const std::string& path) {
    static constexpr std::pair<const char*, const wchar_t*> kTypes[] = {
        {".html", L"text/html; charset=utf-8"},
        {".css", L"text/css; charset=utf-8"},
        {".js", L"text/javascript; charset=utf-8"},
        {".mjs", L"text/javascript; charset=utf-8"},
        {".json", L"application/json"},
        {".woff2", L"font/woff2"},
        {".woff", L"font/woff"},
        {".ttf", L"font/ttf"},
        {".svg", L"image/svg+xml"},
        {".png", L"image/png"},
    };
    for (const auto& [suffix, type] : kTypes) {
        const std::size_t length = std::char_traits<char>::length(suffix);
        if (path.size() > length && path.compare(path.size() - length, length, suffix) == 0) {
            return type;
        }
    }
    return nullptr;
}

void WriteStandardError(const std::string& line) {
    // A GUI program has no console. When a caller redirects standard error,
    // for example CI with Start-Process -RedirectStandardError, it is written.
    HANDLE output = GetStdHandle(STD_ERROR_HANDLE);
    if (output == nullptr || output == INVALID_HANDLE_VALUE) {
        return;
    }
    DWORD written = 0;
    WriteFile(output, line.data(), static_cast<DWORD>(line.size()), &written, nullptr);
}

}  // namespace

LeanSlidesApp::LeanSlidesApp(LaunchOptions options)
    : pendingPaths_(std::move(options.paths)),
      smokeTest_(options.smokeTest),
      exitAfterRenderMs_(options.exitAfterRenderMs) {
    const std::wstring overrideAssets = EnvironmentValue(L"LEANSLIDES_ASSETS_DIR");
    assetDirectory_ = overrideAssets.empty()
                          ? (std::filesystem::path(ExecutableDirectory()) / L"assets").wstring()
                          : CanonicalPath(overrideAssets);
}

int LeanSlidesApp::Run(HINSTANCE instance, int showCommand) {
    instance_ = instance;
    LoadSettings();

    const HRESULT comResult =
        CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    const bool shouldUninitialize = SUCCEEDED(comResult);
    SetCurrentProcessExplicitAppUserModelID(L"LeanSlides.Reader");
    // Which editors are installed is asked of the registry and the shell. The
    // reader wants the answer once its page is there, so the window does not
    // wait for it.
    editorSearch_ = std::async(std::launch::async, [] {
        const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        EditorChoice editor = ResolveEditor();
        if (SUCCEEDED(com)) {
            CoUninitialize();
        }
        return editor;
    });

    if (!CreateMainWindow()) {
        if (shouldUninitialize) {
            CoUninitialize();
        }
        return 1;
    }

    PrepareDeck();
    OpenDocuments(std::exchange(pendingPaths_, {}));
    // The browser starts in processes of its own and needs the window, but
    // not to be on screen. It takes most of a launch, so it is asked for
    // before the window is shown.
    InitializeWebView();
    WaitForBrowserLaunch();
    ShowMainWindow(showCommand);
    LoadPlaces();
    if (!minimized_ && !smokeTest_) {
        SetTimer(window_, kFilePollTimer, kFilePollIntervalMs, nullptr);
    }
    if (smokeTest_) {
        SetTimer(window_, kSmokeTimer, kSmokeTimeoutMs, nullptr);
    }

    MSG message = {};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }

    if (shouldUninitialize) {
        CoUninitialize();
    }
    return smokeTest_ ? exitCode_ : static_cast<int>(message.wParam);
}

LeanSlidesApp::FileStamp LeanSlidesApp::ReadStamp(const std::wstring& path) {
    FileStamp stamp;
    WIN32_FILE_ATTRIBUTE_DATA data = {};
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &data) ||
        (data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
        return stamp;
    }
    stamp.writeTime = data.ftLastWriteTime;
    stamp.size = (static_cast<ULONGLONG>(data.nFileSizeHigh) << 32) | data.nFileSizeLow;
    stamp.valid = true;
    return stamp;
}

bool LeanSlidesApp::SameStamp(const FileStamp& left, const FileStamp& right) {
    return left.valid && right.valid && left.size == right.size &&
           left.writeTime.dwLowDateTime == right.writeTime.dwLowDateTime &&
           left.writeTime.dwHighDateTime == right.writeTime.dwHighDateTime;
}

bool LeanSlidesApp::CreateMainWindow() {
    const settings::Rgb canvas = WindowCanvas();
    WNDCLASSEXW windowClass = {};
    windowClass.cbSize = sizeof(windowClass);
    windowClass.lpfnWndProc = WindowProcedure;
    windowClass.hInstance = instance_;
    windowClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    windowClass.hIcon = LoadIconW(instance_, MAKEINTRESOURCEW(IDI_LEANSLIDES));
    windowClass.hIconSm = static_cast<HICON>(LoadImageW(
        instance_, MAKEINTRESOURCEW(IDI_LEANSLIDES), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR));
    windowClass.hbrBackground = CreateSolidBrush(RGB(canvas.red, canvas.green, canvas.blue));
    windowClass.lpszClassName = kWindowClassName;
    if (!RegisterClassExW(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
        return false;
    }

    const UINT dpi = GetDpiForSystem();
    RECT bounds = {0, 0, MulDiv(1120, dpi, 96), MulDiv(820, dpi, 96)};
    AdjustWindowRectExForDpi(&bounds, WS_OVERLAPPEDWINDOW, FALSE, 0, dpi);

    window_ = CreateWindowExW(
        0, kWindowClassName, L"LeanSlides", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
        bounds.right - bounds.left, bounds.bottom - bounds.top, nullptr, nullptr, instance_,
        this);
    if (window_ == nullptr) {
        return false;
    }
    ApplyWindowTheme();
    return true;
}

void LeanSlidesApp::ShowMainWindow(int showCommand) {
    ShowWindow(window_, smokeTest_ ? SW_SHOWNOACTIVATE : showCommand);
    UpdateWindow(window_);
    TraceTiming("window-visible");
}

// WebView2 answers through the message loop before it launches the browser.
// Its messages are run here until it has, or until kBrowserLaunchWaitMs have
// passed; a slower answer is taken by the main loop, after the window.
void LeanSlidesApp::WaitForBrowserLaunch() {
    const ULONGLONG end = GetTickCount64() + kBrowserLaunchWaitMs;
    while (!browserLaunched_) {
        const ULONGLONG now = GetTickCount64();
        if (now >= end || MsgWaitForMultipleObjectsEx(0, nullptr, static_cast<DWORD>(end - now), QS_ALLINPUT,
                                                      MWMO_INPUTAVAILABLE) == WAIT_TIMEOUT) {
            return;
        }
        MSG message = {};
        while (!browserLaunched_ && PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
            if (message.message == WM_QUIT) {
                PostQuitMessage(static_cast<int>(message.wParam));
                return;
            }
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

LRESULT CALLBACK LeanSlidesApp::WindowProcedure(
    HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    auto* app = reinterpret_cast<LeanSlidesApp*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (message == WM_NCCREATE) {
        const auto* create = reinterpret_cast<CREATESTRUCTW*>(lParam);
        app = static_cast<LeanSlidesApp*>(create->lpCreateParams);
        app->window_ = window;
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(app));
    }
    return app == nullptr ? DefWindowProcW(window, message, wParam, lParam)
                          : app->HandleWindowMessage(message, wParam, lParam);
}

LRESULT LeanSlidesApp::HandleWindowMessage(UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
        case WM_SIZE:
            if (wParam == SIZE_MINIMIZED) {
                SetMinimized(true);
            } else {
                SetMinimized(false);
                ResizeWebView();
            }
            return 0;
        case WM_SETFOCUS:
            // Windows gives focus to the main window when it is activated
            // (Alt+Tab, a click on the title bar); pass it on to the page.
            if (controller_ != nullptr) {
                controller_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            return 0;
        case WM_DPICHANGED: {
            const auto* suggested = reinterpret_cast<RECT*>(lParam);
            SetWindowPos(
                window_, nullptr, suggested->left, suggested->top,
                suggested->right - suggested->left, suggested->bottom - suggested->top,
                SWP_NOACTIVATE | SWP_NOZORDER);
            return 0;
        }
        case WM_GETMINMAXINFO: {
            auto* sizing = reinterpret_cast<MINMAXINFO*>(lParam);
            const UINT dpi = GetDpiForWindow(window_);
            sizing->ptMinTrackSize.x = MulDiv(640, dpi, 96);
            sizing->ptMinTrackSize.y = MulDiv(480, dpi, 96);
            return 0;
        }
        case WM_TIMER:
            if (wParam == kFilePollTimer) {
                PollActiveTab();
            } else if (wParam == kSmokeTimer) {
                CompleteSmoke(false, "timed out before the reader reported a rendered document");
            } else if (wParam == kSmokeProbeTimer) {
                CollectSmokeProbe();
            } else if (wParam == kSavePlacesTimer) {
                SavePlaces();
            } else if (wParam == kWebViewStartTimer) {
                KillTimer(window_, kWebViewStartTimer);
                RetryWebViewOrFail(L"LeanSlides's reader did not start. Close LeanSlides and "
                                   L"open the file again.",
                                   "timeout");
            } else if (wParam == kExitAfterRenderTimer) {
                KillTimer(window_, kExitAfterRenderTimer);
                DestroyWindow(window_);
            }
            return 0;
        case WM_COPYDATA:
            return ReceiveOpenRequest(reinterpret_cast<const COPYDATASTRUCT*>(lParam)) ? TRUE
                                                                                       : FALSE;
        case kOpenPendingMessage:
            OpenDocuments(std::exchange(pendingPaths_, {}));
            return 0;
        case kRecreateWebViewMessage:
            RecreateWebView();
            return 0;
        case WM_SETTINGCHANGE:
            if (theme_ == ThemeMode::System) {
                ApplyWindowTheme();
                if (minimized_) {
                    themeChangedWhileMinimized_ = true;
                } else {
                    SendTheme();
                }
            }
            return 0;
        case WM_ERASEBKGND:
            return 1;
        case WM_ENDSESSION:
            // Windows is signing out and may end the process after this.
            if (wParam != FALSE) {
                SavePlaces();
            }
            return 0;
        case WM_DESTROY:
            SavePlaces();
            KillTimer(window_, kFilePollTimer);
            KillTimer(window_, kSmokeTimer);
            KillTimer(window_, kExitAfterRenderTimer);
            KillTimer(window_, kSmokeProbeTimer);
            KillTimer(window_, kWebViewStartTimer);
            if (controller_ != nullptr) {
                controller_->Close();
            }
            PostQuitMessage(exitCode_);
            return 0;
        default:
            return DefWindowProcW(window_, message, wParam, lParam);
    }
}

void LeanSlidesApp::Fail(const wchar_t* message) {
    if (smokeTest_) {
        CompleteSmoke(false, WideToUtf8(message));
        return;
    }
    MessageBoxW(window_, message, L"LeanSlides could not start", MB_OK | MB_ICONERROR);
}

void LeanSlidesApp::InitializeWebView() {
    // One user-data folder per install. Every LeanSlides process on it starts
    // with identical options, which WebView2 requires for a shared folder. A
    // start that fails or stalls is retried once on a second folder
    // (WebViewStart.h).
    const unsigned start = ++webViewStart_;
    const std::filesystem::path userData = WebViewFolder(
        (std::filesystem::path(LocalAppDataDirectory()) / L"LeanSlides").wstring(),
        onRecoveryFolder_);
    std::error_code ignored;
    std::filesystem::create_directories(userData, ignored);

    auto options = Make<CoreWebView2EnvironmentOptions>();
    const std::wstring profile = EnvironmentValue(L"LEANSLIDES_BROWSER_PROFILE");
    if (profile != L"plain") {
        options->put_AdditionalBrowserArguments(profile == L"gpu" ? kBrowserArgumentsWithGpu
                                                                  : kBrowserArguments);
    }
    // Tracking prevention exists to block third-party web content, which the
    // reader never loads, so skip loading and matching its lists.
    ComPtr<ICoreWebView2EnvironmentOptions5> options5;
    if (SUCCEEDED(options.As(&options5))) {
        options5->put_EnableTrackingPrevention(FALSE);
    }

    const HRESULT startResult = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userData.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, start](HRESULT result, ICoreWebView2Environment* environment) -> HRESULT {
                if (start != webViewStart_) {
                    return S_OK;
                }
                if (FAILED(result) || environment == nullptr) {
                    RetryWebViewOrFail(L"LeanSlides needs the Microsoft Edge WebView2 Runtime. "
                                       L"Install or repair WebView2, then try again.",
                                       "failed stage=environment");
                    return S_OK;
                }
                environment_ = environment;
                TraceTiming("environment-ready");
                const HRESULT launched = environment_->CreateCoreWebView2Controller(
                    window_,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [this, start](HRESULT controllerResult,
                                      ICoreWebView2Controller* controller) -> HRESULT {
                            if (start != webViewStart_) {
                                // A start given up on: its surface must not
                                // sit over the one that replaced it.
                                if (controller != nullptr) {
                                    controller->Close();
                                }
                                return S_OK;
                            }
                            if (FAILED(controllerResult) || controller == nullptr) {
                                RetryWebViewOrFail(
                                    L"Windows could not create LeanSlides's reader surface.",
                                    "failed stage=controller");
                                return S_OK;
                            }
                            controller_ = controller;
                            controller_->get_CoreWebView2(&webView_);
                            TraceTiming("controller-ready");
                            ConfigureWebView();
                            ResizeWebView();
                            // Keys go to the page from the start, not only
                            // after the first click in it.
                            controller_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                            if (minimized_) {
                                controller_->put_IsVisible(FALSE);
                            }
                            NavigateToReader();
                            return S_OK;
                        })
                        .Get());
                browserLaunched_ = true;
                return launched;
            })
            .Get());
    if (FAILED(startResult)) {
        RetryWebViewOrFail(L"LeanSlides could not initialize the WebView2 Runtime.",
                           "failed stage=start");
        return;
    }
    if (!onRecoveryFolder_) {
        SetTimer(window_, kWebViewStartTimer, kWebViewStartTimeoutMs, nullptr);
    }
}

void LeanSlidesApp::RetryWebViewOrFail(const wchar_t* message, const char* reason) {
    KillTimer(window_, kWebViewStartTimer);
    if (NextWebViewStartStep(onRecoveryFolder_) == WebViewStartStep::GiveUp) {
        Fail(message);
        return;
    }
    TraceTiming("webview-retry", std::string("reason=") + reason);
    onRecoveryFolder_ = true;
    // Callbacks of the abandoned start are dropped from here on, also those
    // that arrive before the new start runs. The new start runs from the
    // message loop, not from inside a WebView2 callback.
    ++webViewStart_;
    PostMessageW(window_, kRecreateWebViewMessage, 0, 0);
}

void LeanSlidesApp::ResizeWebView() {
    if (controller_ == nullptr || window_ == nullptr) {
        return;
    }
    RECT bounds = {};
    GetClientRect(window_, &bounds);
    controller_->put_Bounds(bounds);
}

namespace {

void FilterContextMenu(ICoreWebView2ContextMenuItemCollection* items) {
    UINT32 count = 0;
    items->get_Count(&count);
    // Remove from the end so earlier indexes stay valid.
    for (UINT32 index = count; index > 0; --index) {
        ComPtr<ICoreWebView2ContextMenuItem> item;
        if (FAILED(items->GetValueAtIndex(index - 1, &item))) {
            continue;
        }
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND;
        item->get_Kind(&kind);
        wchar_t* rawName = nullptr;
        item->get_Name(&rawName);
        const std::wstring name = rawName == nullptr ? L"" : rawName;
        CoTaskMemFree(rawName);
        const bool keep = kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR ||
                          (kind != COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU &&
                           leanslides::windows_host::IsAllowedContextMenuItem(name));
        if (!keep) {
            items->RemoveValueAtIndex(index - 1);
        }
    }
    // Drop separators left at either end or doubled up.
    bool previousSeparator = true;
    items->get_Count(&count);
    for (UINT32 index = 0; index < count;) {
        ComPtr<ICoreWebView2ContextMenuItem> item;
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND;
        if (SUCCEEDED(items->GetValueAtIndex(index, &item))) {
            item->get_Kind(&kind);
        }
        const bool separator = kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
        if (separator && (previousSeparator || index + 1 == count)) {
            items->RemoveValueAtIndex(index);
            --count;
            continue;
        }
        previousSeparator = separator;
        ++index;
    }
}

}  // namespace

void LeanSlidesApp::ConfigureWebView() {
    ComPtr<ICoreWebView2Settings> settings;
    webView_->get_Settings(&settings);
    settings->put_IsScriptEnabled(TRUE);
    settings->put_IsWebMessageEnabled(TRUE);
    settings->put_AreDefaultScriptDialogsEnabled(FALSE);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_IsZoomControlEnabled(FALSE);

    // The context menu keeps only copy and editing items (ContextMenu.h).
    // Without the event the menu is turned off rather than left whole.
    ComPtr<ICoreWebView2_11> webView11;
    if (SUCCEEDED(webView_.As(&webView11))) {
        settings->put_AreDefaultContextMenusEnabled(TRUE);
        EventRegistrationToken menuToken = {};
        webView11->add_ContextMenuRequested(
            Callback<ICoreWebView2ContextMenuRequestedEventHandler>(
                [](ICoreWebView2*, ICoreWebView2ContextMenuRequestedEventArgs* arguments)
                    -> HRESULT {
                    ComPtr<ICoreWebView2ContextMenuItemCollection> items;
                    if (SUCCEEDED(arguments->get_MenuItems(&items))) {
                        FilterContextMenu(items.Get());
                    }
                    return S_OK;
                })
                .Get(),
            &menuToken);
    } else {
        settings->put_AreDefaultContextMenusEnabled(FALSE);
    }
    settings->put_IsBuiltInErrorPageEnabled(FALSE);

    ComPtr<ICoreWebView2Settings3> settings3;
    if (SUCCEEDED(settings.As(&settings3))) {
        settings3->put_AreBrowserAcceleratorKeysEnabled(FALSE);
    }
    // The reader has no forms, downloads, or web navigation, so autofill and
    // SmartScreen reputation checks have nothing to protect.
    ComPtr<ICoreWebView2Settings4> settings4;
    if (SUCCEEDED(settings.As(&settings4))) {
        settings4->put_IsPasswordAutosaveEnabled(FALSE);
        settings4->put_IsGeneralAutofillEnabled(FALSE);
    }
    ComPtr<ICoreWebView2Settings8> settings8;
    if (SUCCEEDED(settings.As(&settings8))) {
        settings8->put_IsReputationCheckingRequired(FALSE);
    }

    ComPtr<ICoreWebView2Controller2> controller2;
    if (SUCCEEDED(controller_.As(&controller2))) {
        const settings::Rgb canvas = WindowCanvas();
        controller2->put_DefaultBackgroundColor(
            COREWEBVIEW2_COLOR{255, canvas.red, canvas.green, canvas.blue});
    }

    if (smokeTest_) {
        // The smoke check counts Content Security Policy violations from the
        // first script onwards.
        webView_->AddScriptToExecuteOnDocumentCreated(
            L"window.__leanslidesCspViolations = 0;"
            L"document.addEventListener('securitypolicyviolation', function () {"
            L"  window.__leanslidesCspViolations += 1; });",
            nullptr);
    }

    EventRegistrationToken token = {};
    webView_->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* arguments)
                -> HRESULT {
                HandleWebMessage(arguments);
                return S_OK;
            })
            .Get(),
        &token);

    webView_->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* arguments)
                -> HRESULT {
                wchar_t* rawUri = nullptr;
                arguments->get_Uri(&rawUri);
                const std::wstring uri = rawUri == nullptr ? L"" : rawUri;
                CoTaskMemFree(rawUri);
                // Only the reader page itself.
                if (EqualsInsensitive(uri, kReaderUrl) ||
                    EqualsInsensitive(uri, L"about:blank")) {
                    return S_OK;
                }
                arguments->put_Cancel(TRUE);
                // A file dropped on the page arrives as a navigation to its
                // file URL. It opens as a tab; the page itself never navigates.
                if (StartsWithInsensitive(uri, L"file:")) {
                    wchar_t path[32768] = {};
                    DWORD length = static_cast<DWORD>(std::size(path));
                    if (SUCCEEDED(PathCreateFromUrlW(uri.c_str(), path, &length, 0))) {
                        OpenDroppedFile(std::wstring(path));
                    }
                }
                return S_OK;
            })
            .Get(),
        &token);

    webView_->add_NewWindowRequested(
        Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* arguments) -> HRESULT {
                arguments->put_Handled(TRUE);
                return S_OK;
            })
            .Get(),
        &token);

    webView_->add_PermissionRequested(
        Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* arguments) -> HRESULT {
                arguments->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
                return S_OK;
            })
            .Get(),
        &token);

    // The app origin is answered by the host: assets from the assets folder
    // and the active tab's deck from memory. No folder of the
    // user's is ever mapped, and the network is never asked.
    webView_->AddWebResourceRequestedFilter(kAppFilter, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    webView_->add_WebResourceRequested(
        Callback<ICoreWebView2WebResourceRequestedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* arguments)
                -> HRESULT {
                HandleAppRequest(arguments);
                return S_OK;
            })
            .Get(),
        &token);

    webView_->add_ProcessFailed(
        Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* arguments) -> HRESULT {
                COREWEBVIEW2_PROCESS_FAILED_KIND kind = {};
                if (SUCCEEDED(arguments->get_ProcessFailedKind(&kind))) {
                    HandleProcessFailed(kind);
                }
                return S_OK;
            })
            .Get(),
        &token);

    ComPtr<ICoreWebView2_4> webView4;
    if (SUCCEEDED(webView_.As(&webView4))) {
        webView4->add_DownloadStarting(
            Callback<ICoreWebView2DownloadStartingEventHandler>(
                [](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* arguments) -> HRESULT {
                    arguments->put_Cancel(TRUE);
                    return S_OK;
                })
                .Get(),
            &token);
    }
}

void LeanSlidesApp::OpenDroppedFile(const std::wstring& path) {
    const std::filesystem::path dropped(path);
    if (!core::IsSupportedPresentationPath(dropped)) {
        SendStatus("LeanSlides opens .pptx, .ppsx, .potx, .pptm, .ppsm, and .potm files.",
                   "warning");
        return;
    }
    pendingPaths_.push_back(path);
    PostMessageW(window_, kOpenPendingMessage, 0, 0);
}

void LeanSlidesApp::NavigateToReader() {
    if (webView_ == nullptr) {
        return;
    }
    // A new page starts out of the show, so the window does too.
    SetPresenting(false);
    readerReady_ = false;
    webView_->Navigate(kReaderUrl);
}

void LeanSlidesApp::HandleProcessFailed(COREWEBVIEW2_PROCESS_FAILED_KIND kind) {
    if (smokeTest_) {
        CompleteSmoke(false, "a WebView2 process failed");
        return;
    }
    // One window holds every tab, so a crashed renderer would blank all of
    // them. Rebuild from disk, but only a few times a minute so a document
    // that crashes the renderer cannot trap the reader in a reload loop.
    const bool browserExited = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
    if (!browserExited && kind != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) {
        return;
    }
    const ULONGLONG now = GetTickCount64();
    if (now - recoveryWindowStart_ > 60000) {
        recoveryWindowStart_ = now;
        recoveriesInWindow_ = 0;
    }
    if (++recoveriesInWindow_ > 3) {
        return;
    }
    if (browserExited) {
        // The controller cannot be released from inside its own event.
        PostMessageW(window_, kRecreateWebViewMessage, 0, 0);
    } else {
        NavigateToReader();
    }
}

void LeanSlidesApp::RecreateWebView() {
    if (controller_ != nullptr) {
        controller_->Close();
    }
    webView_ = nullptr;
    controller_ = nullptr;
    environment_ = nullptr;
    readerReady_ = false;
    SetPresenting(false);
    ClearDeck();
    InitializeWebView();
}

void LeanSlidesApp::SetMinimized(bool minimized) {
    if (minimized == minimized_) {
        return;
    }
    minimized_ = minimized;
    ComPtr<ICoreWebView2_19> webView19;
    const bool canTarget = webView_ != nullptr && SUCCEEDED(webView_.As(&webView19));

    if (minimized) {
        // Nothing is on screen, so stop polling and let WebView2 trim the
        // renderer. Suspension needs the controller hidden first.
        KillTimer(window_, kFilePollTimer);
        if (controller_ == nullptr) {
            return;
        }
        controller_->put_IsVisible(FALSE);
        if (canTarget) {
            webView19->put_MemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
        }
        ComPtr<ICoreWebView2_3> webView3;
        if (SUCCEEDED(webView_.As(&webView3))) {
            webView3->TrySuspend(Callback<ICoreWebView2TrySuspendCompletedHandler>(
                                     [](HRESULT, BOOL) -> HRESULT { return S_OK; })
                                     .Get());
        }
        return;
    }

    if (controller_ != nullptr) {
        if (canTarget) {
            webView19->put_MemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
        }
        // Showing the controller also resumes a suspended WebView.
        controller_->put_IsVisible(TRUE);
    }
    if (!smokeTest_) {
        SetTimer(window_, kFilePollTimer, kFilePollIntervalMs, nullptr);
    }
    if (themeChangedWhileMinimized_) {
        themeChangedWhileMinimized_ = false;
        SendTheme();
    }
    PollActiveTab();
}

bool LeanSlidesApp::ReceiveOpenRequest(const COPYDATASTRUCT* data) {
    constexpr std::size_t kMaximumPathLength = 32767;
    if (data == nullptr || data->dwData != kOpenDocumentsCopyData ||
        data->cbData % sizeof(wchar_t) != 0 ||
        data->cbData > kMaximumForwardedPaths * (kMaximumPathLength + 1) * sizeof(wchar_t) ||
        (data->cbData != 0 && data->lpData == nullptr)) {
        return false;
    }
    // WM_COPYDATA memory is valid only during this call, so copy the paths out
    // and open them from a posted message after the sender has been released.
    const auto* text = static_cast<const wchar_t*>(data->lpData);
    const std::size_t length = data->cbData / sizeof(wchar_t);
    std::size_t start = 0;
    std::size_t accepted = 0;
    for (std::size_t index = 0; index <= length; ++index) {
        if (index != length && text[index] != L'\0') {
            continue;
        }
        const std::size_t size = index - start;
        if (size != 0 && size <= kMaximumPathLength && accepted < kMaximumForwardedPaths) {
            pendingPaths_.emplace_back(text + start, size);
            ++accepted;
        }
        start = index + 1;
    }
    if (IsIconic(window_)) {
        ShowWindow(window_, SW_RESTORE);
    }
    SetForegroundWindow(window_);
    if (accepted != 0) {
        PostMessageW(window_, kOpenPendingMessage, 0, 0);
    }
    return true;
}

LeanSlidesApp::Tab* LeanSlidesApp::FindTab(unsigned id) {
    const auto found =
        std::find_if(tabs_.begin(), tabs_.end(), [id](const Tab& tab) { return tab.id == id; });
    return found == tabs_.end() ? nullptr : &*found;
}

LeanSlidesApp::Tab* LeanSlidesApp::ActiveTab() {
    return activeTab_ == 0 ? nullptr : FindTab(activeTab_);
}

void LeanSlidesApp::OpenDocuments(const std::vector<std::wstring>& paths) {
    // Tabs are created from their paths alone. Only the tab that ends up
    // active is read and rendered, so opening twenty files costs one render.
    unsigned selected = 0;
    for (const std::wstring& requested : paths) {
        if (requested.empty()) {
            continue;
        }
        const std::wstring path = CanonicalPath(requested);
        const auto existing = std::find_if(tabs_.begin(), tabs_.end(), [&path](const Tab& tab) {
            return SamePath(tab.path, path);
        });
        if (existing != tabs_.end()) {
            selected = existing->id;
            continue;
        }
        if (tabs_.size() >= kMaximumTabs) {
            SendStatus("LeanSlides keeps at most 64 tabs. Close one to open more.", "warning");
            break;
        }
        Tab tab;
        tab.id = nextTabId_++;
        tab.path = path;
        tab.fileName = std::filesystem::path(path).filename().wstring();
        tabs_.push_back(std::move(tab));
        selected = tabs_.back().id;
    }
    if (selected != 0) {
        ActivateTab(selected);
    }
}

void LeanSlidesApp::ActivateTab(unsigned id) {
    if (FindTab(id) == nullptr) {
        return;
    }
    activeTab_ = id;
    UpdateTitle();
    if (!readerReady_) {
        return;  // The reader's "ready" message shows the active tab.
    }
    SendTabs();
    ShowActiveTab(false);
}

void LeanSlidesApp::CloseTab(unsigned id) {
    const auto found =
        std::find_if(tabs_.begin(), tabs_.end(), [id](const Tab& tab) { return tab.id == id; });
    if (found == tabs_.end()) {
        return;
    }
    const bool wasActive = found->id == activeTab_;
    const auto index = static_cast<std::size_t>(std::distance(tabs_.begin(), found));
    tabs_.erase(found);
    if (!wasActive) {
        SendTabs();
        return;
    }
    // Like a browser, select the tab that slid into the closed one's place.
    activeTab_ = tabs_.empty() ? 0 : tabs_[std::min(index, tabs_.size() - 1)].id;
    UpdateTitle();
    SendTabs();
    ShowActiveTab(false);
}

void LeanSlidesApp::ClearDeck() {
    deck_.reset();
    deckTab_ = 0;
    deckGeneration_ = 0;
    deckPlaceKeys_ = {};
}

const EditorChoice& LeanSlidesApp::Editor() {
    if (editorSearch_.valid()) {
        editor_ = editorSearch_.get();
    }
    return editor_;
}

// The deck of a launch is read on its own thread while the browser starts.
// Only the last file given is shown first, so only that one is read.
void LeanSlidesApp::PrepareDeck() {
    if (pendingPaths_.empty() || pendingPaths_.back().empty()) {
        return;
    }
    prepared_ = std::async(std::launch::async, [requested = pendingPaths_.back()] {
        PreparedDeck prepared;
        prepared.path = CanonicalPath(requested);
        prepared.stamp = ReadStamp(prepared.path);
        prepared.result = OpenPresentationWithSharing(prepared.path);
        return prepared;
    });
}

core::OpenResult LeanSlidesApp::TakePreparedDeck(const std::wstring& path, const FileStamp& stamp) {
    if (prepared_.valid()) {
        PreparedDeck prepared = prepared_.get();
        // A file that changed since, or could not be read, is read again.
        if (prepared.path == path && prepared.result.ok && SameStamp(prepared.stamp, stamp)) {
            return std::move(prepared.result);
        }
    }
    return OpenPresentationWithSharing(path);
}

void LeanSlidesApp::ShowActiveTab(bool automaticReload) {
    Tab* tab = ActiveTab();
    if (tab == nullptr) {
        ClearDeck();
        UpdateTitle();
        SendEmpty();
        return;
    }

    // The stamp is taken before the read, so an edit that lands mid-read
    // shows up as a newer stamp on the next poll rather than being missed.
    const FileStamp stamp = ReadStamp(tab->path);
    if (TimingEnabled()) {
        TraceTiming("document-requested", "tab=" + std::to_string(tab->id) +
                                              " generation=" +
                                              std::to_string(tab->generation + 1));
    }
    const ULONGLONG coreStart = GetTickCount64();
    core::OpenResult result = TakePreparedDeck(tab->path, stamp);
    lastCoreMs_ = GetTickCount64() - coreStart;
    if (automaticReload && !result.ok && result.errorCode == "read-failed") {
        SendStatus(
            "The file is still changing or cannot be read. Keeping the last complete view.",
            "warning");
        return;
    }

    ++tab->generation;
    tab->shown = true;
    tab->loaded = stamp;
    tab->pending = {};
    tab->missingReported = false;
    UpdateTitle();
    if (!smokeTest_) {
        AddRecent(tab->path);
    }

    const bool renderable =
        result.ok && core::IsRenderableKind(result.kind) && result.presentation != nullptr;
    ClearDeck();
    std::string json;
    if (renderable) {
        deck_ = std::move(result.presentation);
        deckTab_ = tab->id;
        deckGeneration_ = tab->generation;
        deckPlaceKeys_ = deck_->PlaceKeysFor(WideToUtf8(tab->fileName));
        json.reserve(deck_->IndexJson().size() + 1024);
        json += "{\"type\":\"document\",\"tab\":";
    } else {
        json += "{\"type\":\"fallback\",\"tab\":";
    }
    json += std::to_string(tab->id);
    json += ",\"generation\":";
    json += std::to_string(tab->generation);
    json += ",\"fileName\":\"";
    AppendJson(json, tab->fileName);
    json += "\",\"displayPath\":\"";
    AppendJson(json, tab->path);
    json += '"';
    if (renderable) {
        json += ",\"deckUrl\":\"";
        json += kDeckPrefix;
        json += std::to_string(tab->id) + "/" + std::to_string(tab->generation) + "/";
        json += "\",\"coreMs\":";
        json += std::to_string(lastCoreMs_);
        const auto place = places_.Get(deckPlaceKeys_);
        if (place) {
            json += ",\"place\":";
            json += std::to_string(*place);
        }
        // The smoke test checks that the page can fetch its first slide.
        const std::string first = smokeTest_ ? std::string() : deck_->FirstSlideJson(place.value_or(0));
        if (!first.empty()) {
            json += ",\"first\":";
            json += first;
        }
        json += ",\"index\":";
        json += deck_->IndexJson();
    } else {
        json += ",\"report\":";
        json += core::FailureJson(result);
    }
    json += '}';
    if (!renderable && smokeTest_) {
        CompleteSmoke(false, "the smoke fixture is not a presentation LeanSlides shows");
        return;
    }
    PostJson(json);
}

void LeanSlidesApp::HandleAppRequest(ICoreWebView2WebResourceRequestedEventArgs* arguments) {
    if (environment_ == nullptr) {
        return;
    }
    ComPtr<ICoreWebView2WebResourceRequest> request;
    if (FAILED(arguments->get_Request(&request))) {
        return;
    }
    wchar_t* rawUri = nullptr;
    wchar_t* rawMethod = nullptr;
    request->get_Uri(&rawUri);
    request->get_Method(&rawMethod);
    const std::string uri = rawUri == nullptr ? std::string() : WideToUtf8(rawUri);
    const bool isGet = rawMethod != nullptr && std::wstring_view(rawMethod) == L"GET";
    CoTaskMemFree(rawUri);
    CoTaskMemFree(rawMethod);

    const std::wstring commonHeaders =
        L"X-Content-Type-Options: nosniff\r\nCache-Control: no-store";
    const auto respond = [this, arguments](IStream* content, int status, const wchar_t* reason,
                                           const std::wstring& headers) {
        ComPtr<ICoreWebView2WebResourceResponse> response;
        if (SUCCEEDED(environment_->CreateWebResourceResponse(
                content, status, reason, headers.c_str(), &response))) {
            arguments->put_Response(response.Get());
        }
    };

    if (!isGet) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    if (uri.compare(0, kDeckPrefix.size(), kDeckPrefix) != 0) {
        ServeAsset(uri, respond, commonHeaders);
        return;
    }
    ServeDeck(uri, respond, commonHeaders);
}

template <typename Respond>
void LeanSlidesApp::ServeDeck(
    const std::string& uri, const Respond& respond, const std::wstring& commonHeaders) {
    const auto request = ParseDeckUrl(uri);
    if (!request ||
        !IsCurrentDeckRequest(*request, deck_ != nullptr, deckTab_, deckGeneration_, activeTab_)) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    // Keeps the deck alive for this request even if a reload replaces it.
    const std::shared_ptr<core::Presentation> deck = deck_;
    std::string body;
    std::wstring contentType = L"application/json; charset=utf-8";
    const ULONGLONG start = GetTickCount64();
    switch (request->resource) {
        case DeckResource::Index:
            body = deck->IndexJson();
            break;
        case DeckResource::Details:
            body = deck->DetailsJson();
            break;
        case DeckResource::Slide: {
            if (request->slide >= deck->SlideCount()) {
                respond(nullptr, 404, L"Not Found", commonHeaders);
                return;
            }
            std::string errorCode;
            if (!deck->SlideJson(request->slide, body, errorCode)) {
                // The reader shows this slide as one that could not be read.
                body = "{\"error\":\"";
                core::AppendJsonString(body, errorCode.empty() ? "read-failed" : errorCode);
                body += "\"}";
            }
            break;
        }
        case DeckResource::Media: {
            std::string mediaType;
            if (!deck->Media(request->mediaId, body, mediaType) ||
                !IsServableMediaType(mediaType)) {
                respond(nullptr, 404, L"Not Found", commonHeaders);
                return;
            }
            contentType = Utf8ToWide(mediaType);
            break;
        }
    }
    if (body.size() > UINT_MAX) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    if (TimingEnabled() && request->resource == DeckResource::Slide) {
        TraceTiming("slide-served", "tab=" + std::to_string(request->tab) +
                                        " slide=" + std::to_string(request->slide) +
                                        " ms=" + std::to_string(GetTickCount64() - start) +
                                        " bytes=" + std::to_string(body.size()));
    }
    ComPtr<IStream> stream;
    stream.Attach(SHCreateMemStream(
        reinterpret_cast<const BYTE*>(body.data()), static_cast<UINT>(body.size())));
    if (stream == nullptr) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    respond(stream.Get(), 200, L"OK", L"Content-Type: " + contentType + L"\r\n" + commonHeaders);
}

template <typename Respond>
void LeanSlidesApp::ServeAsset(
    const std::string& uri, const Respond& respond, const std::wstring& commonHeaders) {
    const std::string relative = AssetPath(uri);
    const wchar_t* contentType = relative.empty() ? nullptr : AssetContentType(relative);
    if (contentType == nullptr) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    std::wstring candidate = assetDirectory_;
    if (!candidate.empty() && candidate.back() != L'\\') {
        candidate.push_back(L'\\');
    }
    for (const wchar_t character : Utf8ToWide(relative)) {
        candidate.push_back(character == L'/' ? L'\\' : character);
    }
    WIN32_FILE_ATTRIBUTE_DATA data = {};
    const bool regular =
        core::IsPathWithin(std::filesystem::path(assetDirectory_), std::filesystem::path(candidate)) &&
        GetFileAttributesExW(candidate.c_str(), GetFileExInfoStandard, &data) &&
        (data.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) == 0 &&
        ((static_cast<ULONGLONG>(data.nFileSizeHigh) << 32) | data.nFileSizeLow) <= kMaximumAssetBytes;
    ComPtr<IStream> stream;
    if (!regular || FAILED(SHCreateStreamOnFileEx(candidate.c_str(), STGM_READ | STGM_SHARE_DENY_WRITE,
                                                  FILE_ATTRIBUTE_NORMAL, FALSE, nullptr, &stream))) {
        respond(nullptr, 404, L"Not Found", commonHeaders);
        return;
    }
    if (TimingEnabled()) {
        TraceTiming("asset-served", "path=" + relative);
    }
    std::wstring headers = std::wstring(L"Content-Type: ") + contentType + L"\r\n" + commonHeaders;
    if (relative == "reader.html") {
        headers += kReaderPreload;
    }
    respond(stream.Get(), 200, L"OK", headers);
}

void LeanSlidesApp::OpenDocumentDialog() {
    ComPtr<IFileOpenDialog> dialog;
    if (FAILED(CoCreateInstance(
            CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog)))) {
        SendStatus("Windows could not open the file picker.", "error");
        return;
    }
    const COMDLG_FILTERSPEC filters[] = {
        {L"Presentations", L"*.pptx;*.ppsx;*.potx;*.pptm;*.ppsm;*.potm"},
        {L"All files", L"*.*"}};
    dialog->SetFileTypes(static_cast<UINT>(std::size(filters)), filters);
    dialog->SetTitle(L"Open presentations");
    DWORD options = 0;
    dialog->GetOptions(&options);
    dialog->SetOptions(options | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM | FOS_ALLOWMULTISELECT);
    if (dialog->Show(window_) != S_OK) {
        return;
    }
    ComPtr<IShellItemArray> selected;
    if (FAILED(dialog->GetResults(&selected))) {
        return;
    }
    DWORD count = 0;
    selected->GetCount(&count);
    std::vector<std::wstring> paths;
    for (DWORD index = 0; index < count; ++index) {
        ComPtr<IShellItem> item;
        if (FAILED(selected->GetItemAt(index, &item))) {
            continue;
        }
        wchar_t* rawPath = nullptr;
        if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &rawPath)) && rawPath != nullptr) {
            paths.emplace_back(rawPath);
        }
        CoTaskMemFree(rawPath);
    }
    OpenDocuments(paths);
}

void LeanSlidesApp::PollActiveTab() {
    // Only the visible tab is watched. A background tab is read again when it
    // is selected, so it can never show a stale document.
    Tab* tab = ActiveTab();
    if (tab == nullptr || !tab->shown || !readerReady_) {
        return;
    }
    const FileStamp current = ReadStamp(tab->path);
    if (!current.valid) {
        if (!tab->missingReported) {
            SendStatus("The file was moved or deleted. The last complete view is still shown.",
                       "warning");
            tab->missingReported = true;
        }
        return;
    }
    tab->missingReported = false;
    if (SameStamp(current, tab->loaded)) {
        tab->pending.valid = false;
        return;
    }
    if (!SameStamp(current, tab->pending)) {
        tab->pending = current;
        tab->pendingSince = GetTickCount64();
        return;
    }
    if (GetTickCount64() - tab->pendingSince >= 350) {
        ShowActiveTab(true);
    }
}

void LeanSlidesApp::UpdateTitle() {
    const Tab* tab = ActiveTab();
    const std::wstring title = tab == nullptr || tab->fileName.empty()
                                   ? std::wstring(L"LeanSlides")
                                   : tab->fileName + L" - LeanSlides";
    SetWindowTextW(window_, title.c_str());
}

void LeanSlidesApp::PostJson(const std::string& json) {
    if (webView_ == nullptr || !readerReady_) {
        return;
    }
    const std::wstring wide = Utf8ToWide(json);
    if (!wide.empty()) {
        webView_->PostWebMessageAsJson(wide.c_str());
    }
}

void LeanSlidesApp::SendHost() {
    std::string json = "{\"type\":\"host\",\"platform\":\"windows\",\"version\":\"";
    json += LEANSLIDES_VERSION_STRING;
    json += "\",\"editor\":{\"kind\":\"";
    json += EditorKindName(Editor().kind);
    json += "\",\"label\":\"";
    core::AppendJsonString(json, Editor().label);
    json += "\"},\"language\":\"";
    json += settings::LanguageName(language_);
    json += "\",\"tabs\":true}";
    PostJson(json);
}

void LeanSlidesApp::SendTheme() {
    std::string json = "{\"type\":\"theme\",\"theme\":\"";
    json += ThemeName();
    json += "\"}";
    PostJson(json);
}

void LeanSlidesApp::SendTabs() {
    std::string json = "{\"type\":\"tabs\",\"active\":";
    json += std::to_string(activeTab_);
    json += ",\"tabs\":[";
    for (std::size_t index = 0; index < tabs_.size(); ++index) {
        const Tab& tab = tabs_[index];
        json += index == 0 ? "{\"id\":" : ",{\"id\":";
        json += std::to_string(tab.id);
        json += ",\"name\":\"";
        AppendJson(json, tab.fileName);
        json += "\",\"path\":\"";
        AppendJson(json, tab.path);
        json += "\"}";
    }
    json += "]}";
    PostJson(json);
}

void LeanSlidesApp::SendEmpty() {
    std::string json = "{\"type\":\"empty\",\"recent\":[";
    for (std::size_t index = 0; index < recent_.size(); ++index) {
        json += index == 0 ? "{\"path\":\"" : ",{\"path\":\"";
        AppendJson(json, recent_[index]);
        json += "\",\"name\":\"";
        AppendJson(json, std::filesystem::path(recent_[index]).filename().wstring());
        json += "\"}";
    }
    json += "]}";
    PostJson(json);
}

void LeanSlidesApp::SendStatus(std::string_view message, const char* tone) {
    std::string json = "{\"type\":\"status\",\"message\":\"";
    core::AppendJsonString(json, message);
    json += "\",\"tone\":\"";
    json += tone == nullptr ? "info" : tone;
    json += "\"}";
    PostJson(json);
}

void LeanSlidesApp::HandleWebMessage(ICoreWebView2WebMessageReceivedEventArgs* arguments) {
    wchar_t* rawSource = nullptr;
    arguments->get_Source(&rawSource);
    const std::wstring source = rawSource == nullptr ? L"" : rawSource;
    CoTaskMemFree(rawSource);
    if (!StartsWithInsensitive(source, kAppOrigin)) {
        return;
    }
    wchar_t* rawJson = nullptr;
    if (FAILED(arguments->get_WebMessageAsJson(&rawJson)) || rawJson == nullptr) {
        CoTaskMemFree(rawJson);
        return;
    }
    const std::string json = WideToUtf8(rawJson);
    CoTaskMemFree(rawJson);
    const auto message = host_json::ParseMessage(json);
    if (!message) {
        return;
    }
    const auto type = host_json::GetString(*message, "type");
    if (!type) {
        return;
    }

    if (*type == "ready") {
        KillTimer(window_, kWebViewStartTimer);
        TraceTiming("webview-ready",
                    "pageMs=" + std::to_string(host_json::GetUnsigned(*message, "ms").value_or(0)));
        readerReady_ = true;
        SendHost();
        SendTheme();
        SendTabs();
        ShowActiveTab(false);
        return;
    }
    if (!readerReady_) {
        return;
    }
    if (*type == "rendered" || *type == "renderFailed") {
        HandleRendered(*message, *type == "renderFailed");
    } else if (*type == "open") {
        OpenDocumentDialog();
    } else if (*type == "openRecent") {
        const auto path = host_json::GetString(*message, "path");
        if (path) {
            const std::wstring wide = Utf8ToWide(*path);
            const bool known = std::any_of(recent_.begin(), recent_.end(),
                                           [&wide](const std::wstring& item) {
                                               return SamePath(item, wide);
                                           });
            if (known) {
                OpenDocuments({wide});
            }
        }
    } else if (*type == "clearRecent") {
        recent_.clear();
        SaveSettings();
        if (ActiveTab() == nullptr) {
            SendEmpty();
        }
    } else if (*type == "clearPlaces") {
        ClearPlaces();
    } else if (*type == "openInEditor") {
        OpenInEditor(host_json::GetUnsigned(*message, "tab").value_or(activeTab_));
    } else if (*type == "link") {
        if (const auto href = host_json::GetString(*message, "href")) {
            HandleLink(*href);
        }
    } else if (*type == "setTheme") {
        const auto theme = host_json::GetString(*message, "theme");
        if (theme && settings::IsThemeName(*theme)) {
            theme_ = settings::ParseTheme(*theme);
            SaveSettings();
            ApplyWindowTheme();
            SendTheme();
        }
    } else if (*type == "setLanguage") {
        const auto language = host_json::GetString(*message, "language");
        if (language && settings::IsLanguageName(*language)) {
            language_ = settings::ParseLanguage(*language);
            SaveSettings();
        }
    } else if (*type == "present") {
        SetPresenting(host_json::GetBool(*message, "on").value_or(false));
    } else if (*type == "selectTab") {
        const auto id = host_json::GetUnsigned(*message, "id");
        if (id && *id != activeTab_) {
            ActivateTab(*id);
        }
    } else if (*type == "closeTab") {
        if (const auto id = host_json::GetUnsigned(*message, "id")) {
            CloseTab(*id);
        }
    } else if (*type == "reload") {
        if (ActiveTab() != nullptr) {
            ShowActiveTab(false);
        }
    }
}

void LeanSlidesApp::HandleRendered(const host_json::Object& message, bool failed) {
    const auto tab = host_json::GetUnsigned(message, "tab");
    const auto generation = host_json::GetUnsigned(message, "generation");
    const Tab* active = ActiveTab();
    // A message for an older generation describes a view that is gone.
    if (!tab || !generation || active == nullptr || *tab != active->id ||
        *generation != active->generation) {
        return;
    }
    if (!failed) {
        if (TimingEnabled()) {
            TraceTiming(
                "rendered",
                "tab=" + std::to_string(*tab) + " generation=" + std::to_string(*generation) +
                    " slide=" +
                    std::to_string(host_json::GetUnsigned(message, "slide").value_or(0)) +
                    " readerMs=" +
                    std::to_string(host_json::GetUnsigned(message, "ms").value_or(0)));
        }
        if (const auto slide = host_json::GetUnsigned(message, "slide")) {
            RememberPlace(*slide);
        }
        if (exitAfterRenderMs_ && !firstRenderSeen_) {
            SetTimer(window_, kExitAfterRenderTimer, *exitAfterRenderMs_, nullptr);
        }
        firstRenderSeen_ = true;
    }
    if (!smokeTest_) {
        return;
    }
    if (failed) {
        CompleteSmoke(false, "the reader reported renderFailed: " +
                                 host_json::GetString(message, "message").value_or(""));
        return;
    }
    smokeRenderMs_ = host_json::GetUnsigned(message, "ms").value_or(0);
    StartSmokeProbe();
}

void LeanSlidesApp::HandleLink(const std::string& rawHref) {
    // The same rule as every host (src/core/Links.h): http and https with a
    // host, and mailto with only its addresses, subject, body, cc, and bcc,
    // opened by the system handler after a click.
    const auto normalized = leanslides::core::NormalizeExternalLink(rawHref);
    if (!normalized) {
        SendStatus("LeanSlides opens web and email links only.", "warning");
        return;
    }
    const std::string& href = *normalized;
    const std::wstring wide = Utf8ToWide(href);
    const auto result = reinterpret_cast<INT_PTR>(
        ShellExecuteW(window_, L"open", wide.c_str(), nullptr, nullptr, SW_SHOWNORMAL));
    if (result <= 32) {
        SendStatus("Windows could not open that link.", "error");
    }
}

void LeanSlidesApp::OpenInEditor(unsigned tabId) {
    const Tab* tab = FindTab(tabId);
    if (tab == nullptr) {
        tab = ActiveTab();
    }
    if (tab == nullptr) {
        return;
    }
    switch (LaunchEditor(Editor(), tab->path)) {
        case LaunchResult::Started:
            break;
        case LaunchResult::OpenedWeb:
            SendStatus(
                "PowerPoint for the web opened in your browser. Upload the file there to "
                "edit it.",
                "info");
            break;
        default:
            SendStatus("LeanSlides could not start the editor.", "error");
            break;
    }
}

void LeanSlidesApp::StartSmokeProbe() {
    if (smokeComplete_ || smokeProbeStarted_ || webView_ == nullptr) {
        return;
    }
    smokeProbeStarted_ = true;
    // The probe asks the host for what the reader does not ask for yet: the
    // details, the slide with the picture, and the picture itself, plus three
    // addresses the host must refuse. ExecuteScript does not wait for
    // promises, so the results land in window.__leanslidesProbe and
    // CollectSmokeProbe reads them.
    static constexpr wchar_t kStart[] = LR"JS(
(function () {
  var probe = window.__leanslidesProbe = { done: false };
  var first = performance.getEntriesByType("resource").map(function (entry) {
    return entry.name;
  }).filter(function (name) { return /\/slide\/0\.json$/.test(name); })[0];
  if (!first) { probe.error = "the reader never asked for slide 0"; probe.done = true; return; }
  var base = first.replace(/slide\/0\.json$/, "");
  var parts = base.match(/\/deck\/(\d+)\/(\d+)\/$/);
  var stale = base.replace(/\/(\d+)\/$/, "/" + (parseInt(parts[2], 10) + 1) + "/");
  function status(url) { return fetch(url).then(function (r) { return r.status; }); }
  function picture(node) {
    if (!node) return null;
    if (node.media) return node.media;
    var children = node.children || [];
    for (var i = 0; i < children.length; i += 1) {
      var found = picture(children[i]);
      if (found) return found;
    }
    return null;
  }
  Promise.all([
    fetch(base + "details.json").then(function (r) { return r.json(); }),
    fetch(base + "slide/1.json").then(function (r) { return r.json(); }),
    status(stale + "index.json"),
    status(base + "slide/" + (parseInt(document.documentElement.dataset.slides, 10) || 0) + ".json"),
    status(base + "media?id=" + encodeURIComponent("/ppt/slideMasters/slideMaster1.xml"))
  ]).then(function (results) {
    var details = results[0];
    probe.detailSlides = (details.slides || []).length;
    probe.notes = (details.slides || []).filter(function (s) { return s.notes; }).length;
    probe.staleStatus = results[2];
    probe.outOfRangeStatus = results[3];
    probe.unnamedMediaStatus = results[4];
    var id = null;
    (results[1].shapes || []).forEach(function (shape) { id = id || picture(shape); });
    if (!id) { probe.error = "slide 2 names no picture"; probe.done = true; return; }
    var image = new Image();
    image.onload = function () { probe.pictureWidth = image.naturalWidth; probe.done = true; };
    image.onerror = function () { probe.pictureWidth = 0; probe.done = true; };
    image.src = base + "media?id=" + encodeURIComponent(id);
  }).catch(function (error) { probe.error = String(error); probe.done = true; });
}())
)JS";
    webView_->ExecuteScript(
        kStart, Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
                    [this](HRESULT result, LPCWSTR) -> HRESULT {
                        if (FAILED(result)) {
                            CompleteSmoke(false, "the DOM probe could not start");
                        } else {
                            SetTimer(window_, kSmokeProbeTimer, 100, nullptr);
                        }
                        return S_OK;
                    })
                    .Get());
}

void LeanSlidesApp::CollectSmokeProbe() {
    if (smokeComplete_ || webView_ == nullptr) {
        KillTimer(window_, kSmokeProbeTimer);
        return;
    }
    if (++smokeProbePolls_ > 100) {
        KillTimer(window_, kSmokeProbeTimer);
        CompleteSmoke(false, "the DOM probe did not finish in 10 seconds");
        return;
    }
    // A slide is drawn and has text, the probe's requests came back as
    // expected, no resource came from outside the app origin, and the Content
    // Security Policy reported nothing.
    static constexpr wchar_t kCollect[] = LR"JS(
(function () {
  var probe = window.__leanslidesProbe || {};
  if (!probe.done) return "pending";
  var origin = location.protocol + "//" + location.host + "/";
  var root = document.documentElement;
  var drawn = document.querySelector("[data-rendered-slide]");
  var offOrigin = performance.getEntriesByType("resource").filter(function (entry) {
    return entry.name.indexOf(origin) !== 0;
  }).map(function (entry) { return entry.name; });
  return JSON.stringify({
    state: root.dataset.renderState || "",
    slides: drawn ? parseInt(root.dataset.slides || "0", 10) || 0 : 0,
    text: drawn ? (drawn.textContent || "").trim().length : 0,
    detailSlides: probe.detailSlides || 0,
    notes: probe.notes || 0,
    pictureWidth: probe.pictureWidth || 0,
    staleStatus: probe.staleStatus || 0,
    outOfRangeStatus: probe.outOfRangeStatus || 0,
    unnamedMediaStatus: probe.unnamedMediaStatus || 0,
    error: probe.error || "",
    offOrigin: offOrigin.length,
    firstOffOrigin: offOrigin[0] || "",
    csp: window.__leanslidesCspViolations || 0
  });
}())
)JS";
    webView_->ExecuteScript(
        kCollect,
        Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
            [this](HRESULT result, LPCWSTR resultJson) -> HRESULT {
                if (smokeComplete_) {
                    return S_OK;
                }
                if (FAILED(result) || resultJson == nullptr) {
                    KillTimer(window_, kSmokeProbeTimer);
                    CompleteSmoke(false, "the DOM probe failed");
                    return S_OK;
                }
                std::string inner;
                host_json::Object values;
                const std::string outer = WideToUtf8(resultJson);
                if (!host_json::Parser(outer).ParseStringDocument(inner)) {
                    KillTimer(window_, kSmokeProbeTimer);
                    CompleteSmoke(false, "the DOM probe returned " + outer);
                    return S_OK;
                }
                if (inner == "pending") {
                    return S_OK;
                }
                KillTimer(window_, kSmokeProbeTimer);
                if (!host_json::Parser(inner).ParseObjectDocument(values)) {
                    CompleteSmoke(false, "the DOM probe returned " + inner);
                    return S_OK;
                }
                const auto number = [&values](const char* key) {
                    return host_json::GetUnsigned(values, key).value_or(0);
                };
                const unsigned slides = number("slides");
                // Keys reach the page only when keyboard focus is inside the
                // WebView, a child of the main window, not on the main window.
                const HWND focus = GetFocus();
                bool focusInPage = focus != nullptr && IsChild(window_, focus);
                // Windows focuses the main window when it is activated again;
                // the page must get it back.
                SetFocus(window_);
                const HWND refocused = GetFocus();
                focusInPage = focusInPage && refocused != nullptr && IsChild(window_, refocused);
                const bool success = focusInPage &&
                    host_json::GetString(values, "state").value_or("") == "ready" &&
                    slides >= 1 && number("text") > 0 && number("detailSlides") == slides &&
                    number("notes") >= 1 && number("pictureWidth") > 0 &&
                    number("staleStatus") == 404 && number("outOfRangeStatus") == 404 &&
                    number("unnamedMediaStatus") == 404 &&
                    host_json::GetString(values, "error").value_or("x").empty() &&
                    host_json::GetUnsigned(values, "offOrigin").value_or(1) == 0 &&
                    host_json::GetUnsigned(values, "csp").value_or(1) == 0;
                CompleteSmoke(success, inner + " focusInPage=" + (focusInPage ? "yes" : "no") +
                                           " renderMs=" + std::to_string(smokeRenderMs_));
                return S_OK;
            })
            .Get());
}

void LeanSlidesApp::CompleteSmoke(bool success, const std::string& detail) {
    if (!smokeTest_ || smokeComplete_) {
        return;
    }
    smokeComplete_ = true;
    exitCode_ = success ? 0 : 1;
    WriteStandardError(std::string("LeanSlides Windows smoke: ") + (success ? "PASS: " : "FAIL: ") +
                       detail + "\n");
    if (window_ != nullptr) {
        DestroyWindow(window_);
    } else {
        PostQuitMessage(exitCode_);
    }
}

void LeanSlidesApp::LoadSettings() {
    wchar_t value[16] = {};
    DWORD bytes = sizeof(value);
    if (RegGetValueW(HKEY_CURRENT_USER, kSettingsKey, L"Theme", RRF_RT_REG_SZ, nullptr, value,
                     &bytes) == ERROR_SUCCESS) {
        theme_ = settings::ParseTheme(WideToUtf8(value));
    }
    bytes = sizeof(value);
    if (RegGetValueW(HKEY_CURRENT_USER, kSettingsKey, L"Language", RRF_RT_REG_SZ, nullptr, value,
                     &bytes) == ERROR_SUCCESS) {
        language_ = settings::ParseLanguage(WideToUtf8(value));
    }
    DWORD recentBytes = 0;
    if (RegGetValueW(HKEY_CURRENT_USER, kSettingsKey, L"Recent", RRF_RT_REG_MULTI_SZ, nullptr,
                     nullptr, &recentBytes) == ERROR_SUCCESS &&
        recentBytes > 0 && recentBytes < 1024 * 1024) {
        std::wstring buffer(recentBytes / sizeof(wchar_t) + 1, L'\0');
        if (RegGetValueW(HKEY_CURRENT_USER, kSettingsKey, L"Recent", RRF_RT_REG_MULTI_SZ,
                         nullptr, buffer.data(), &recentBytes) == ERROR_SUCCESS) {
            std::size_t start = 0;
            while (start < buffer.size() && buffer[start] != L'\0' &&
                   recent_.size() < kMaximumRecent) {
                const std::size_t end = buffer.find(L'\0', start);
                recent_.push_back(buffer.substr(start, end - start));
                start = end + 1;
            }
        }
    }
}

// %LOCALAPPDATA%\LeanSlides\places.txt, or places.txt in the folder that
// LEANSLIDES_TEST_DATA_DIR names, for tests and measurements.
void LeanSlidesApp::LoadPlaces() {
    if (smokeTest_) {
        return;
    }
    const std::wstring testFolder = EnvironmentValue(L"LEANSLIDES_TEST_DATA_DIR");
    const std::filesystem::path folder =
        testFolder.empty() ? std::filesystem::path(LocalAppDataDirectory()) / L"LeanSlides"
                           : std::filesystem::path(testFolder);
    placesPath_ = (folder / L"places.txt").wstring();
    std::ifstream file(std::filesystem::path(placesPath_), std::ios::binary);
    if (!file) {
        return;
    }
    std::string text(core::kMaximumPlacesTextBytes, '\0');
    file.read(text.data(), static_cast<std::streamsize>(text.size()));
    text.resize(static_cast<std::size_t>(file.gcount()));
    places_.Load(text);
}

// Written whole to a new file, which then takes the old one's place. A file
// that cannot be written costs the places, never the deck on screen.
void LeanSlidesApp::SavePlaces() {
    KillTimer(window_, kSavePlacesTimer);
    if (!placesChanged_ || placesPath_.empty()) {
        return;
    }
    placesChanged_ = false;
    const std::filesystem::path path(placesPath_);
    const std::filesystem::path temporary(placesPath_ + L".new");
    std::error_code ignored;
    std::filesystem::create_directories(path.parent_path(), ignored);
    bool written = false;
    {
        std::ofstream file(temporary, std::ios::binary | std::ios::trunc);
        const std::string text = places_.Serialize();
        file.write(text.data(), static_cast<std::streamsize>(text.size()));
        file.close();
        written = !file.fail();
    }
    if (!written ||
        !MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING)) {
        DeleteFileW(temporary.c_str());
    }
}

void LeanSlidesApp::RememberPlace(std::uint32_t slide) {
    if (placesPath_.empty() ||
        !places_.Set(deckPlaceKeys_, slide, static_cast<std::uint64_t>(std::time(nullptr)))) {
        return;
    }
    placesChanged_ = true;
    SetTimer(window_, kSavePlacesTimer, kSavePlacesDelayMs, nullptr);
}

void LeanSlidesApp::ClearPlaces() {
    KillTimer(window_, kSavePlacesTimer);
    placesChanged_ = false;
    places_.Clear();
    if (!placesPath_.empty() && !DeleteFileW(placesPath_.c_str())) {
        const DWORD error = GetLastError();
        if (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND) {
            SendStatus("LeanSlides could not delete its reading positions file.", "error");
            return;
        }
    }
    PostJson("{\"type\":\"placesCleared\"}");
}

void LeanSlidesApp::SaveSettings() const {
    if (smokeTest_) {
        return;
    }
    HKEY key = nullptr;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, kSettingsKey, 0, nullptr, 0, KEY_SET_VALUE, nullptr,
                        &key, nullptr) != ERROR_SUCCESS) {
        return;
    }
    const std::wstring theme = Utf8ToWide(ThemeName());
    RegSetValueExW(key, L"Theme", 0, REG_SZ, reinterpret_cast<const BYTE*>(theme.c_str()),
                   static_cast<DWORD>((theme.size() + 1) * sizeof(wchar_t)));
    const std::wstring language = Utf8ToWide(settings::LanguageName(language_));
    RegSetValueExW(key, L"Language", 0, REG_SZ, reinterpret_cast<const BYTE*>(language.c_str()),
                   static_cast<DWORD>((language.size() + 1) * sizeof(wchar_t)));
    std::wstring multi;
    for (const std::wstring& path : recent_) {
        multi += path;
        multi.push_back(L'\0');
    }
    multi.push_back(L'\0');
    RegSetValueExW(key, L"Recent", 0, REG_MULTI_SZ, reinterpret_cast<const BYTE*>(multi.data()),
                   static_cast<DWORD>(multi.size() * sizeof(wchar_t)));
    RegCloseKey(key);
}

void LeanSlidesApp::SetPresenting(bool presenting) {
    if (presenting == presenting_ || window_ == nullptr) {
        return;
    }
    if (presenting) {
        // A borderless window over the whole monitor, restored exactly on Esc.
        MONITORINFO monitor = {sizeof(monitor)};
        if (!GetWindowPlacement(window_, &savedPlacement_) ||
            !GetMonitorInfoW(MonitorFromWindow(window_, MONITOR_DEFAULTTONEAREST), &monitor)) {
            PostJson("{\"type\":\"presenting\",\"on\":false}");
            return;
        }
        savedStyle_ = GetWindowLongPtrW(window_, GWL_STYLE);
        presenting_ = true;
        SetWindowLongPtrW(window_, GWL_STYLE,
                          (savedStyle_ & ~static_cast<LONG_PTR>(WS_OVERLAPPEDWINDOW)) | WS_POPUP);
        SetWindowPos(window_, HWND_TOP, monitor.rcMonitor.left, monitor.rcMonitor.top,
                     monitor.rcMonitor.right - monitor.rcMonitor.left,
                     monitor.rcMonitor.bottom - monitor.rcMonitor.top,
                     SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    } else {
        presenting_ = false;
        SetWindowLongPtrW(window_, GWL_STYLE, savedStyle_);
        SetWindowPlacement(window_, &savedPlacement_);
        SetWindowPos(window_, nullptr, 0, 0, 0, 0,
                     SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER |
                         SWP_FRAMECHANGED);
    }
    PostJson(presenting_ ? "{\"type\":\"presenting\",\"on\":true}"
                         : "{\"type\":\"presenting\",\"on\":false}");
}

void LeanSlidesApp::AddRecent(const std::wstring& path) {
    recent_.erase(std::remove_if(recent_.begin(), recent_.end(),
                                 [&path](const std::wstring& item) { return SamePath(item, path); }),
                  recent_.end());
    recent_.insert(recent_.begin(), path);
    if (recent_.size() > kMaximumRecent) {
        recent_.resize(kMaximumRecent);
    }
    SaveSettings();
}

void LeanSlidesApp::ApplyWindowTheme() {
    if (window_ == nullptr) {
        return;
    }
    const BOOL dark = EffectiveDarkTheme() ? TRUE : FALSE;
    constexpr DWORD kImmersiveDarkMode = 20;
    if (FAILED(DwmSetWindowAttribute(window_, kImmersiveDarkMode, &dark, sizeof(dark)))) {
        constexpr DWORD kImmersiveDarkModeLegacy = 19;
        DwmSetWindowAttribute(window_, kImmersiveDarkModeLegacy, &dark, sizeof(dark));
    }
    ComPtr<ICoreWebView2Controller2> controller2;
    if (controller_ != nullptr && SUCCEEDED(controller_.As(&controller2))) {
        const settings::Rgb canvas = WindowCanvas();
        controller2->put_DefaultBackgroundColor(
            COREWEBVIEW2_COLOR{255, canvas.red, canvas.green, canvas.blue});
    }
}

// The theme's canvas, painted before the reader draws, so a launch or a theme
// change shows no flash of another colour.
settings::Rgb LeanSlidesApp::WindowCanvas() const {
    return settings::ThemeCanvas(theme_, SystemUsesDarkApps());
}

bool LeanSlidesApp::EffectiveDarkTheme() const {
    return settings::IsDarkTheme(theme_, SystemUsesDarkApps());
}

const char* LeanSlidesApp::ThemeName() const {
    return settings::ThemeName(theme_);
}

}  // namespace leanslides::windows_host
