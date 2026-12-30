#import "LSDocumentWindowController.h"

#import "LSAppDelegate.h"
#import "LSDocument.h"
#import "LSEditor.h"
#import "LSSchemeHandler.h"
#import "LSText.h"
#import "LSTiming.h"

#import <WebKit/WebKit.h>

#include "leanslides-version.h"
#include "core/Links.h"
#include "core/ReaderSettings.h"

#include <optional>
#include <string>

namespace {

NSString *OrBlank(NSString *value) {
    return value != nil ? value : @"";
}

NSNumber *OrZero(NSNumber *value) {
    return value != nil ? value : @0;
}

NSString *const LSThemeKey = @"LeanSlidesTheme";
NSString *const LSReaderURLString = @"leanslides://app/reader.html";
constexpr NSUInteger kMaximumMessageLength = 65536;

NSString *ThemeString(leanslides::settings::Theme theme) {
    return @(leanslides::settings::ThemeName(theme));
}

leanslides::settings::Theme ThemeFromString(NSString *name) {
    return leanslides::settings::ParseTheme(name.UTF8String != nullptr ? name.UTF8String : "");
}

// One of system, light, dark, dim, or dusk; anything else saved reads as System.
NSString *CurrentTheme(void) {
    return ThemeString(ThemeFromString([NSUserDefaults.standardUserDefaults stringForKey:LSThemeKey]));
}

// auto, en, zh-CN, ja, or ru; anything else saved reads as auto.
NSString *CurrentLanguage(void) {
    return @(leanslides::settings::LanguageName(LSLanguageSetting()));
}

BOOL IsAppURL(NSURL *URL) {
    return [URL.scheme.lowercaseString isEqualToString:LSAppScheme] &&
           [URL.host.lowercaseString isEqualToString:@"app"] && URL.port == nil;
}

BOOL ContainsNUL(NSString *value) {
    const unichar nul = 0;
    return [value rangeOfString:[NSString stringWithCharacters:&nul length:1]].location !=
           NSNotFound;
}

NSString *StringValue(NSDictionary *message, NSString *key) {
    id value = message[key];
    return [value isKindOfClass:NSString.class] ? value : nil;
}

// A non-negative whole number that fits in 32 bits, or nil.
NSNumber *UnsignedValue(NSDictionary *message, NSString *key) {
    id value = message[key];
    if (![value isKindOfClass:NSNumber.class] || value == (__bridge id)kCFBooleanTrue ||
        value == (__bridge id)kCFBooleanFalse) {
        return nil;
    }
    const double number = [value doubleValue];
    if (number < 0 || number > 4294967295.0 ||
        number != static_cast<double>(static_cast<unsigned long long>(number))) {
        return nil;
    }
    return @(static_cast<unsigned long long>(number));
}

LSAppDelegate *Delegate(void) {
    id delegate = NSApp.delegate;
    return [delegate isKindOfClass:LSAppDelegate.class] ? delegate : nil;
}

NSString *JSONText(id object) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
    return data == nil ? nil : [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

// The smoke probe, after the reader reports the first slide drawn. It asks
// the host for what the reader does not ask for yet (the details, slide 2
// and its picture) and for three addresses the host must refuse, then
// checks the page (docs/HOST.md, "Smoke test contract").
constexpr char kSmokeProbe[] = R"JS(
var root = document.documentElement;
var origin = location.protocol + "//" + location.host + "/";
// base, the deck address, comes from the host, which also checks that the
// reader fetched slide/0.json from it.
var parts = base.match(/\/deck\/(\d+)\/(\d+)\/$/);
if (!parts) return JSON.stringify({ error: "no deck address" });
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
var result = {};
try {
  var details = await fetch(base + "details.json").then(function (r) { return r.json(); });
  var second = await fetch(base + "slide/1.json").then(function (r) { return r.json(); });
  result.staleStatus = await status(stale + "index.json");
  result.outOfRangeStatus = await status(base + "slide/" +
    (parseInt(root.dataset.slides, 10) || 0) + ".json");
  result.unnamedMediaStatus = await status(base + "media?id=" +
    encodeURIComponent("/ppt/slideMasters/slideMaster1.xml"));
  result.detailSlides = (details.slides || []).length;
  result.notes = (details.slides || []).filter(function (s) { return s.notes; }).length;
  window.__leanslidesFirstText = details.slides && details.slides[0] ? details.slides[0].text : "";
  var id = null;
  (second.shapes || []).forEach(function (shape) { id = id || picture(shape); });
  if (!id) {
    result.error = "slide 2 names no picture";
  } else {
    result.pictureWidth = await new Promise(function (resolve) {
      var image = new Image();
      image.onload = function () { resolve(image.naturalWidth); };
      image.onerror = function () { resolve(0); };
      image.src = base + "media?id=" + encodeURIComponent(id);
    });
  }
} catch (error) {
  result.error = String(error);
}
var drawn = document.querySelector("[data-rendered-slide]");
var offOrigin = performance.getEntriesByType("resource").filter(function (entry) {
  return entry.name.indexOf(origin) !== 0;
}).map(function (entry) { return entry.name; });
result.state = root.dataset.renderState || "";
result.slides = drawn ? parseInt(root.dataset.slides || "0", 10) || 0 : 0;
result.text = drawn ? (drawn.textContent || "").trim().length : 0;
result.offOrigin = offOrigin.length;
result.firstOffOrigin = offOrigin[0] || "";
result.csp = window.__leanslidesCspViolations || 0;
result.lang = root.lang;
result.open = document.getElementById("openButton").textContent;
return JSON.stringify(result);
)JS";

}  // namespace

// WKUserContentController keeps its handler alive; this proxy keeps the
// window controller from being retained by its own web view.
@interface LSWeakScriptMessageHandler : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) id<WKScriptMessageHandler> delegate;
// The page's "ready" when it came before a window took the page over.
@property(nonatomic) WKScriptMessage *early;
@end

@implementation LSWeakScriptMessageHandler
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    id<WKScriptMessageHandler> delegate = self.delegate;
    if (delegate == nil) {
        self.early = message;
        return;
    }
    [delegate userContentController:userContentController didReceiveScriptMessage:message];
}
@end

// The page's context menu keeps only copy and text-editing items. WebKit's
// own items such as "Download Linked File", "Open Link", and "Open Image in
// New Window" would fetch what the deck points to.
static BOOL LSIsAllowedMenuItem(NSMenuItem *item) {
    if (item.isSeparatorItem) {
        return YES;
    }
    if (item.hasSubmenu) {
        return NO;
    }
    static NSSet<NSString *> *allowedIdentifiers;
    static NSSet<NSString *> *allowedActions;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
      allowedIdentifiers = [NSSet setWithArray:@[ @"WKMenuItemIdentifierCopy" ]];
      allowedActions = [NSSet setWithArray:@[ @"copy:", @"selectAll:" ]];
    });
    if (item.identifier != nil && [allowedIdentifiers containsObject:item.identifier]) {
        return YES;
    }
    return item.action != nullptr &&
           [allowedActions containsObject:NSStringFromSelector(item.action)];
}

@interface LSReaderWebView : WKWebView
@end

@implementation LSReaderWebView
- (void)willOpenMenu:(NSMenu *)menu withEvent:(NSEvent *)event {
    [super willOpenMenu:menu withEvent:event];
    for (NSMenuItem *item in [menu.itemArray copy]) {
        if (!LSIsAllowedMenuItem(item)) {
            [menu removeItem:item];
        }
    }
    // Drop separators left at either end or doubled up.
    BOOL previousSeparator = YES;
    for (NSMenuItem *item in [menu.itemArray copy]) {
        if (item.isSeparatorItem && previousSeparator) {
            [menu removeItem:item];
            continue;
        }
        previousSeparator = item.isSeparatorItem;
    }
    if (menu.itemArray.lastObject.isSeparatorItem) {
        [menu removeItem:menu.itemArray.lastObject];
    }
}
@end

// The reader page of one window with what answers it.
@interface LSReader : NSObject
@property(nonatomic) LSReaderWebView *webView;
@property(nonatomic) LSSchemeHandler *schemeHandler;
@property(nonatomic) LSWeakScriptMessageHandler *messageProxy;
@end

@implementation LSReader
@end

// The page prepared at launch, until the first window takes it.
static LSReader *LSPreparedReader;

// A window's content size when it opens. The page has it from the start, so
// that it is not laid out for another size first.
static const NSRect LSWindowFrame = {{0, 0}, {1180, 780}};

@interface LSDocumentWindowController () <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
                                          WKScriptMessageHandler> {
    WKWebView *_webView;
    LSSchemeHandler *_schemeHandler;
    LSWeakScriptMessageHandler *_messageProxy;
    BOOL _readerReady;
    BOOL _windowShown;
    void (^_smokeCompletion)(BOOL, NSString *);
    BOOL _smokeProbeStarted;
    NSUInteger _smokeRenderMs;
    // Web content recoveries in the current minute: at most three reloads,
    // then the window stays as it is.
    NSTimeInterval _recoveryWindowStart;
    NSUInteger _recoveriesInWindow;
    // The show: the window is in full screen because the reader asked.
    BOOL _presenting;
    // Set when AppKit has finished entering full screen, cleared when it has
    // finished leaving. The style mask says full screen from the start of
    // the transition, while macOS still drops keys.
    BOOL _inFullScreen;
}
@end

@implementation LSDocumentWindowController

- (instancetype)initWithDocument:(LSDocument *)document {
    NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                              NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
    NSWindow *window = [[NSWindow alloc] initWithContentRect:LSWindowFrame
                                                   styleMask:style
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    window.title = @"LeanSlides";
    window.minSize = NSMakeSize(640, 480);
    // Decks group as system window tabs, which is LeanSlides' tab strip on
    // macOS; the reader's own strip stays hidden.
    window.tabbingMode = NSWindowTabbingModePreferred;
    window.tabbingIdentifier = @"io.github.abooodbah.LeanSlides.reader";
    // Presenting is the window in macOS full screen, on its own Space.
    window.collectionBehavior |= NSWindowCollectionBehaviorFullScreenPrimary;

    self = [super initWithWindow:window];
    if (self != nil) {
        window.delegate = self;
        [self configureWebViewForDocument:document];
        [self applyWindowTheme:CurrentTheme()];
        [window center];
    }
    return self;
}

- (LSDocument *)deckDocument {
    return (LSDocument *)self.document;
}

+ (void)prepareReader {
    if (LSPreparedReader == nil) {
        LSPreparedReader = [self makeReader];
        [self loadReaderInto:LSPreparedReader.webView];
    }
}

+ (LSReader *)makeReader {
    LSReader *reader = [[LSReader alloc] init];
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    // Nothing is kept between launches: no cookies, cache or storage on disk.
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    configuration.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeAll;
    if (@available(macOS 12.3, *)) {
        configuration.preferences.elementFullscreenEnabled = NO;
    }

    NSURL *assetRoot = [NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"assets"
                                                                        isDirectory:YES];
    reader.schemeHandler = [[LSSchemeHandler alloc] initWithAssetRoot:assetRoot];
    [configuration setURLSchemeHandler:reader.schemeHandler forURLScheme:LSAppScheme];

    reader.messageProxy = [[LSWeakScriptMessageHandler alloc] init];
    [configuration.userContentController addScriptMessageHandler:reader.messageProxy
                                                            name:@"leanslides"];

    if (Delegate().smokeTesting) {
        reader.schemeHandler.recordsRequests = YES;
        // The smoke check counts Content Security Policy violations from the
        // first script onwards.
        WKUserScript *probe = [[WKUserScript alloc]
              initWithSource:@"window.__leanslidesCspViolations = 0;"
                             @"document.addEventListener('securitypolicyviolation', function () {"
                             @"  window.__leanslidesCspViolations += 1; });"
               injectionTime:WKUserScriptInjectionTimeAtDocumentStart
            forMainFrameOnly:YES];
        [configuration.userContentController addUserScript:probe];
    }

    LSReaderWebView *webView = [[LSReaderWebView alloc] initWithFrame:LSWindowFrame
                                                        configuration:configuration];
    webView.allowsMagnification = NO;
    webView.allowsBackForwardNavigationGestures = NO;
    webView.allowsLinkPreview = NO;
    if (@available(macOS 13.3, *)) {
        webView.inspectable = NO;
    }
    reader.webView = webView;
    return reader;
}

- (void)configureWebViewForDocument:(LSDocument *)document {
    LSReader *prepared = LSPreparedReader;
    LSPreparedReader = nil;
    LSReader *reader = prepared != nil ? prepared : [LSDocumentWindowController makeReader];
    _webView = reader.webView;
    _schemeHandler = reader.schemeHandler;
    _schemeHandler.document = document;
    _messageProxy = reader.messageProxy;
    _messageProxy.delegate = self;
    _webView.translatesAutoresizingMaskIntoConstraints = NO;
    _webView.navigationDelegate = self;
    _webView.UIDelegate = self;

    NSView *contentView = self.window.contentView;
    [contentView addSubview:_webView];
    [NSLayoutConstraint activateConstraints:@[
        [_webView.leadingAnchor constraintEqualToAnchor:contentView.leadingAnchor],
        [_webView.trailingAnchor constraintEqualToAnchor:contentView.trailingAnchor],
        [_webView.topAnchor constraintEqualToAnchor:contentView.topAnchor],
        [_webView.bottomAnchor constraintEqualToAnchor:contentView.bottomAnchor],
    ]];
    self.window.initialFirstResponder = _webView;

    WKScriptMessage *early = _messageProxy.early;
    _messageProxy.early = nil;
    if (early != nil) {
        // The page is ready. It is answered once the document has this
        // window, which is after this method.
        dispatch_async(dispatch_get_main_queue(), ^{
          [self userContentController:self->_webView.configuration.userContentController
              didReceiveScriptMessage:early];
        });
    } else if (prepared == nil || !_webView.loading) {
        // A page of its own, or a prepared one whose web process ended.
        [self loadReader];
    }
}

+ (void)loadReaderInto:(WKWebView *)webView {
    [webView loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:LSReaderURLString]
                                          cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                      timeoutInterval:15.0]];
}

- (void)loadReader {
    _readerReady = NO;
    // A new page starts out of the show, so the window does too.
    if ([self isPresenting]) {
        _presenting = NO;
        [self.window toggleFullScreen:nil];
    }
    [LSDocumentWindowController loadReaderInto:_webView];
}

- (void)dealloc {
    [_webView.configuration.userContentController removeScriptMessageHandlerForName:@"leanslides"];
    _webView.navigationDelegate = nil;
    _webView.UIDelegate = nil;
}

- (void)showWindow:(id)sender {
    [super showWindow:sender];
    [self.window makeFirstResponder:_webView];
    if (!_windowShown) {
        _windowShown = YES;
        LSTraceTiming(@"window-visible", nil);
    }
}

- (void)windowDidLoad {
    [super windowDidLoad];
    [self updateTitle];
}

- (void)updateTitle {
    NSString *name = self.deckDocument.hasSourceFile ? self.deckDocument.displayName : nil;
    self.window.title = name.length > 0 ? name : @"LeanSlides";
}

#pragma mark - Host to reader

// The message travels as JSON text and is parsed in the page, so numbers
// and booleans keep their JSON types.
- (void)deliverJSON:(NSString *)json {
    if (!_readerReady || json == nil) {
        return;
    }
    [_webView callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('leanslides-message', "
                                  @"{detail: JSON.parse(payload)}))"
                        arguments:@{@"payload" : json}
                          inFrame:nil
                   inContentWorld:WKContentWorld.pageWorld
                completionHandler:^(id result, NSError *error) {
                  (void)result;
                  if (error != nil) {
                      NSLog(@"LeanSlides could not deliver a message to its reader: %@", error);
                  }
                }];
}

- (void)deliver:(NSDictionary<NSString *, id> *)payload {
    [self deliverJSON:JSONText(payload)];
}

- (void)sendHost {
    [self deliver:@{
        @"type" : @"host",
        @"platform" : @"macos",
        @"version" : @LEANSLIDES_VERSION_STRING,
        @"editor" : @{@"kind" : LSEditor.shared.kind, @"label" : LSEditor.shared.label},
        @"language" : CurrentLanguage(),
        @"tabs" : @NO,
    }];
}

- (void)sendTheme {
    [self deliver:@{@"type" : @"theme", @"theme" : CurrentTheme()}];
}

- (void)sendCurrentDocument {
    if (!_readerReady) {
        return;
    }
    [self deliverJSON:[self.deckDocument readerPayloadJSON]];
    if (_smokeCompletion != nil && !self.deckDocument.isRenderable) {
        [self finishSmoke:NO detail:@"the smoke fixture is not a presentation LeanSlides shows"];
    }
}

- (void)documentContentDidChange {
    [self updateTitle];
    [self sendCurrentDocument];
}

- (void)showStatus:(NSString *)message tone:(NSString *)tone {
    [self deliver:@{@"type" : @"status", @"message" : message, @"tone" : tone}];
}

#pragma mark - Reader to host

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    (void)userContentController;
    if (!message.frameInfo.isMainFrame || !IsAppURL(message.frameInfo.request.URL) ||
        ![message.body isKindOfClass:NSString.class]) {
        return;
    }
    NSString *text = (NSString *)message.body;
    if (text.length == 0 || text.length > kMaximumMessageLength || ContainsNUL(text)) {
        return;
    }
    id parsed = [NSJSONSerialization JSONObjectWithData:[text dataUsingEncoding:NSUTF8StringEncoding]
                                                options:0
                                                  error:nil];
    if (![parsed isKindOfClass:NSDictionary.class]) {
        return;
    }
    NSDictionary *body = parsed;
    NSString *type = StringValue(body, @"type");
    if (type == nil) {
        return;
    }
    if ([type isEqualToString:@"ready"]) {
        LSTraceTiming(@"webview-ready", nil);
        _readerReady = YES;
        [self sendHost];
        [self sendTheme];
        [self sendCurrentDocument];
        return;
    }
    if (!_readerReady) {
        return;
    }
    if ([type isEqualToString:@"rendered"] || [type isEqualToString:@"renderFailed"]) {
        [self handleRendered:body failed:[type isEqualToString:@"renderFailed"]];
    } else if ([type isEqualToString:@"open"]) {
        [NSDocumentController.sharedDocumentController openDocument:nil];
    } else if ([type isEqualToString:@"openRecent"]) {
        NSString *path = StringValue(body, @"path");
        if (path != nil && [[LSDocument recentPaths] containsObject:path]) {
            [Delegate() openURL:[NSURL fileURLWithPath:path]];
        }
    } else if ([type isEqualToString:@"clearPlaces"]) {
        [LSDocument clearPlaces];
        [self deliver:@{@"type" : @"placesCleared"}];
    } else if ([type isEqualToString:@"clearRecent"]) {
        [LSDocument clearRecent];
        if (!self.deckDocument.hasSourceFile) {
            [self sendCurrentDocument];
        }
    } else if ([type isEqualToString:@"link"]) {
        [self handleLink:StringValue(body, @"href")];
    } else if ([type isEqualToString:@"openInEditor"]) {
        [self openInEditor];
    } else if ([type isEqualToString:@"present"]) {
        id on = body[@"on"];
        [self setPresenting:on == (__bridge id)kCFBooleanTrue];
    } else if ([type isEqualToString:@"setTheme"]) {
        NSString *theme = StringValue(body, @"theme");
        if (theme != nil && theme.UTF8String != nullptr &&
            leanslides::settings::IsThemeName(theme.UTF8String)) {
            [self storeTheme:ThemeString(ThemeFromString(theme))];
        }
    } else if ([type isEqualToString:@"setLanguage"]) {
        NSString *language = StringValue(body, @"language");
        if (language != nil && language.UTF8String != nullptr &&
            leanslides::settings::IsLanguageName(language.UTF8String)) {
            [NSUserDefaults.standardUserDefaults
                setObject:@(leanslides::settings::LanguageName(
                              leanslides::settings::ParseLanguage(language.UTF8String)))
                   forKey:LSLanguageKey];
            // The menus follow the choice, and so does every other window.
            [Delegate() installMainMenu];
            for (NSWindow *window in NSApp.windows) {
                id controller = window.windowController;
                if (controller != self && [controller isKindOfClass:LSDocumentWindowController.class]) {
                    [controller sendHost];
                }
            }
        }
    } else if ([type isEqualToString:@"reload"]) {
        [self.deckDocument reloadFromDisk];
    }
}

- (void)handleRendered:(NSDictionary *)body failed:(BOOL)failed {
    NSNumber *tab = UnsignedValue(body, @"tab");
    NSNumber *generation = UnsignedValue(body, @"generation");
    LSDocument *document = self.deckDocument;
    // A message for an older generation describes a view that is gone.
    if (tab == nil || generation == nil || tab.unsignedIntValue != document.tabId ||
        generation.unsignedIntValue != document.generation) {
        return;
    }
    if (failed) {
        if (_smokeCompletion != nil) {
            [self finishSmoke:NO
                       detail:[@"the reader reported renderFailed: "
                                  stringByAppendingString:OrBlank(StringValue(body, @"message"))]];
        }
        return;
    }
    NSNumber *milliseconds = UnsignedValue(body, @"ms");
    if (LSTimingEnabled()) {
        LSTraceTiming(@"rendered",
                      [NSString stringWithFormat:@"tab=%@ generation=%@ slide=%@ readerMs=%@", tab,
                                                 generation, OrZero(UnsignedValue(body, @"slide")),
                                                 OrZero(milliseconds)]);
    }
    NSNumber *slide = UnsignedValue(body, @"slide");
    if (slide != nil) {
        [self.deckDocument rememberSlide:slide.unsignedIntValue];
    }
    [Delegate() documentDidRender];
    if (_smokeCompletion != nil && !_smokeProbeStarted) {
        _smokeProbeStarted = YES;
        _smokeRenderMs = milliseconds.unsignedIntegerValue;
        [self probeSmoke];
    }
}

- (void)handleLink:(NSString *)href {
    if (href.length == 0 || href.length > 8192 || ContainsNUL(href)) {
        return;
    }
    // The same rule as every host (src/core/Links.h): http and https with a
    // host, and mailto with only its addresses, subject, body, cc, and bcc.
    // The link goes to the system, which opens the user's browser or mail
    // app; LeanSlides itself fetches nothing.
    const char *utf8 = href.UTF8String;
    const auto normalized =
        utf8 == nullptr ? std::nullopt : leanslides::core::NormalizeExternalLink(utf8);
    NSURL *URL = normalized ? [NSURL URLWithString:@(normalized->c_str())] : nil;
    if (URL == nil) {
        [self showStatus:@"LeanSlides opens web and email links only." tone:@"warning"];
        return;
    }
    if (![NSWorkspace.sharedWorkspace openURL:URL]) {
        [self showStatus:@"macOS could not open that link." tone:@"error"];
    }
}

- (void)openInEditor {
    LSDocument *document = self.deckDocument;
    if (!document.hasSourceFile || document.fileURL == nil) {
        return;
    }
    __weak LSDocumentWindowController *weakSelf = self;
    [LSEditor.shared openFileURL:document.fileURL
                      completion:^(NSString *message, NSString *tone) {
                        if (message != nil) {
                            [weakSelf showStatus:message tone:tone];
                        }
                      }];
}

#pragma mark - Presenting

// The reader asked for the show (Command+Return, F5, the Present button) or
// for its end (Esc). The window goes in and out of macOS full screen; the
// reader hears "presenting" once the window has changed, and also when the
// user leaves full screen another way (the green button, Control+Command+F).
- (void)setPresenting:(BOOL)on {
    const BOOL fullScreen = (self.window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    _presenting = on;
    if (on != fullScreen) {
        [self.window toggleFullScreen:nil];
    } else {
        [self deliver:@{@"type" : @"presenting", @"on" : @(on)}];
    }
}

- (BOOL)isPresenting {
    return _presenting && _inFullScreen;
}

- (void)windowDidEnterFullScreen:(NSNotification *)notification {
    (void)notification;
    _inFullScreen = YES;
    if (_presenting) {
        [self deliver:@{@"type" : @"presenting", @"on" : @YES}];
    }
}

- (void)windowDidExitFullScreen:(NSNotification *)notification {
    (void)notification;
    _inFullScreen = NO;
    _presenting = NO;
    [self deliver:@{@"type" : @"presenting", @"on" : @NO}];
}

- (void)windowDidFailToEnterFullScreen:(NSWindow *)window {
    (void)window;
    _presenting = NO;
    [self deliver:@{@"type" : @"presenting", @"on" : @NO}];
}

- (void)storeTheme:(NSString *)theme {
    [NSUserDefaults.standardUserDefaults setObject:theme forKey:LSThemeKey];
    // Every window follows the same theme, as on Windows.
    for (NSWindow *window in NSApp.windows) {
        id controller = window.windowController;
        if ([controller isKindOfClass:LSDocumentWindowController.class]) {
            [controller applyWindowTheme:theme];
            [controller sendTheme];
        }
    }
}

// Dark, Dim, and Dusk give the window a dark frame; System follows macOS.
- (void)applyWindowTheme:(NSString *)theme {
    const leanslides::settings::Theme parsed = ThemeFromString(theme);
    if (parsed == leanslides::settings::Theme::Dark || parsed == leanslides::settings::Theme::Dim ||
        parsed == leanslides::settings::Theme::Dusk) {
        self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    } else if (parsed == leanslides::settings::Theme::Light) {
        self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    } else {
        self.window.appearance = nil;
    }
}

#pragma mark - Smoke test

- (void)runSmokeCheckWithCompletion:(void (^)(BOOL success, NSString *detail))completion {
    _smokeCompletion = [completion copy];
    if (_readerReady && !self.deckDocument.isRenderable) {
        [self finishSmoke:NO detail:@"the smoke fixture is not a presentation LeanSlides shows"];
    }
}

- (void)finishSmoke:(BOOL)success detail:(NSString *)detail {
    void (^completion)(BOOL, NSString *) = _smokeCompletion;
    _smokeCompletion = nil;
    if (completion != nil) {
        completion(success, detail);
    }
}

- (void)probeSmoke {
    LSDocument *document = self.deckDocument;
    NSString *deckPath = [NSString stringWithFormat:@"deck/%u/%u/", document.tabId, document.generation];
    if (![_schemeHandler.answeredPaths containsObject:[deckPath stringByAppendingString:@"slide/0.json"]]) {
        [self finishSmoke:NO detail:@"the reader never asked for slide 0"];
        return;
    }
    NSString *base = [@"leanslides://app/" stringByAppendingString:deckPath];
    [_webView callAsyncJavaScript:@(kSmokeProbe)
                        arguments:@{@"base" : base}
                          inFrame:nil
                   inContentWorld:WKContentWorld.pageWorld
                completionHandler:^(id result, NSError *error) {
                  if (error != nil || ![result isKindOfClass:NSString.class]) {
                      [self finishSmoke:NO
                                 detail:(error.localizedDescription != nil ? error.localizedDescription : @"the DOM probe returned nothing")];
                      return;
                  }
                  NSString *summary = result;
                  id parsed = [NSJSONSerialization
                      JSONObjectWithData:[summary dataUsingEncoding:NSUTF8StringEncoding]
                                 options:0
                                   error:nil];
                  NSDictionary *values = [parsed isKindOfClass:NSDictionary.class] ? parsed : @{};
                  // The page shows the interface language the host resolved,
                  // and a language other than English is translated.
                  NSString *expected = LSInterfaceLanguage();
                  const BOOL translated =
                      [values[@"lang"] isEqual:expected] &&
                      ([expected isEqualToString:@"en"] || ![values[@"open"] isEqual:@"Open"]);
                  const NSInteger slides = [values[@"slides"] integerValue];
                  const BOOL success =
                      translated && [values[@"state"] isEqual:@"ready"] && slides >= 1 &&
                      [values[@"text"] integerValue] > 0 &&
                      [values[@"detailSlides"] integerValue] == slides &&
                      [values[@"notes"] integerValue] >= 1 &&
                      [values[@"pictureWidth"] integerValue] > 0 &&
                      [values[@"staleStatus"] integerValue] == 404 &&
                      [values[@"outOfRangeStatus"] integerValue] == 404 &&
                      [values[@"unnamedMediaStatus"] integerValue] == 404 &&
                      values[@"error"] == nil && values[@"offOrigin"] != nil &&
                      [values[@"offOrigin"] integerValue] == 0 && values[@"csp"] != nil &&
                      [values[@"csp"] integerValue] == 0;
                  NSString *detail = [NSString
                      stringWithFormat:@"%@ answered=%lu renderMs=%lu editor=%@", summary,
                                       static_cast<unsigned long>(
                                           self->_schemeHandler.answeredPaths.count),
                                       static_cast<unsigned long>(self->_smokeRenderMs),
                                       LSEditor.shared.kind];
                  if (!success) {
                      [self finishSmoke:NO detail:detail];
                      return;
                  }
                  [self runSmokeExtrasWithDetail:detail];
                }];
}

#pragma mark - Smoke test extras

// Polls condition every 0.1 s until it holds or timeout passes.
- (void)waitFor:(BOOL (^)(void))condition
        timeout:(NSTimeInterval)timeout
           then:(void (^)(BOOL ok))next {
    if (condition()) {
        next(YES);
        return;
    }
    if (timeout <= 0) {
        next(NO);
        return;
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      [self waitFor:condition timeout:timeout - 0.1 then:next];
    });
}

// A real key press, through NSApp as AppKit delivers one, so WebKit treats
// it as the user's.
- (void)pressKey:(NSString *)characters
        ignoring:(NSString *)ignoring
            code:(unsigned short)code
           flags:(NSEventModifierFlags)flags {
    for (NSNumber *type in @[ @(NSEventTypeKeyDown), @(NSEventTypeKeyUp) ]) {
        NSEvent *event = [NSEvent keyEventWithType:static_cast<NSEventType>(type.unsignedIntegerValue)
                                          location:NSZeroPoint
                                     modifierFlags:flags
                                         timestamp:NSProcessInfo.processInfo.systemUptime
                                      windowNumber:self.window.windowNumber
                                           context:nil
                                        characters:characters
                       charactersIgnoringModifiers:ignoring
                                         isARepeat:NO
                                           keyCode:code];
        [NSApp sendEvent:event];
    }
}

- (void)bringToFront {
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
    [self.window makeFirstResponder:_webView];
}

// After the probe passes: LEANSLIDES_SMOKE_WALK=1 sends real keys (copy,
// then the show and its end), and LEANSLIDES_SMOKE_SECOND opens a second
// deck that must join this window as a tab.
- (void)runSmokeExtrasWithDetail:(NSString *)detail {
    NSDictionary<NSString *, NSString *> *environment = NSProcessInfo.processInfo.environment;
    if ([environment[@"LEANSLIDES_SMOKE_WALK"] isEqualToString:@"1"]) {
        [self bringToFront];
        [self walkCopyWithDetail:detail];
        return;
    }
    [self runSmokeTabsWithDetail:detail];
}

- (void)walkCopyWithDetail:(NSString *)detail {
    NSPasteboard *pasteboard = NSPasteboard.generalPasteboard;
    [pasteboard clearContents];
    // Let activation settle before the first key.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      [self pressKey:@"C" ignoring:@"c" code:8 flags:NSEventModifierFlagCommand | NSEventModifierFlagShift];
      [self waitFor:^BOOL { return [pasteboard stringForType:NSPasteboardTypeString].length > 0; }
            timeout:3
               then:^(BOOL copiedSomething) {
                 [self->_webView evaluateJavaScript:@"window.__leanslidesFirstText || ''"
                                  completionHandler:^(id expected, NSError *error) {
                                    (void)error;
                                    NSString *copied = [pasteboard stringForType:NSPasteboardTypeString];
                                    copied = [copied stringByReplacingOccurrencesOfString:@"\r\n"
                                                                               withString:@"\n"];
                                    const BOOL same = copiedSomething && [expected isKindOfClass:NSString.class] &&
                                                      [expected length] > 0 && [copied isEqualToString:expected];
                                    if (!same) {
                                        [self finishSmoke:NO
                                                   detail:[NSString stringWithFormat:
                                                                        @"%@ walk: the pasteboard holds \"%@\", "
                                                                        @"not slide 1's text \"%@\"",
                                                                        detail, OrBlank(copied),
                                                                        [expected isKindOfClass:NSString.class]
                                                                            ? expected
                                                                            : @""]];
                                        return;
                                    }
                                    [self walkPresentWithDetail:detail];
                                  }];
               }];
    });
}

- (void)walkPresentWithDetail:(NSString *)detail {
    [self pressKey:@"\r" ignoring:@"\r" code:36 flags:NSEventModifierFlagCommand];
    [self waitFor:^BOOL { return [self isPresenting]; }
          timeout:8
             then:^(BOOL entered) {
               if (!entered) {
                   [self finishSmoke:NO
                              detail:[detail stringByAppendingString:
                                                 @" walk: Command+Return did not put the window in full screen"]];
                   return;
               }
               // isPresenting holds once AppKit has finished entering full
               // screen; the key window may still be settling on its Space.
               dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
                 [self.window makeKeyAndOrderFront:nil];
                 [self.window makeFirstResponder:self->_webView];
                 [self pressKey:@"\x1b" ignoring:@"\x1b" code:53 flags:0];
                 [self waitFor:^BOOL { return !self->_inFullScreen; }
                       timeout:8
                          then:^(BOOL left) {
                            if (!left) {
                                [self finishSmoke:NO
                                           detail:[detail stringByAppendingString:
                                                              @" walk: Esc did not leave full screen"]];
                                return;
                            }
                            [self runSmokeTabsWithDetail:[detail stringByAppendingString:
                                                                     @" walk=fullscreen,windowed,copied"]];
                          }];
               });
             }];
}

- (void)runSmokeTabsWithDetail:(NSString *)detail {
    NSString *second = NSProcessInfo.processInfo.environment[@"LEANSLIDES_SMOKE_SECOND"];
    if (second.length == 0) {
        [self finishSmoke:YES detail:detail];
        return;
    }
    [self bringToFront];
    [NSDocumentController.sharedDocumentController
        openDocumentWithContentsOfURL:[NSURL fileURLWithPath:second]
                              display:YES
                    completionHandler:^(NSDocument *document, BOOL wasOpen, NSError *error) {
                      (void)wasOpen;
                      if (document == nil || error != nil) {
                          [self finishSmoke:NO
                                     detail:[detail stringByAppendingString:@" tabs: the second deck did not open"]];
                          return;
                      }
                      [self waitFor:^BOOL { return self.window.tabbedWindows.count == 2; }
                            timeout:5
                               then:^(BOOL grouped) {
                                 [self finishSmoke:grouped
                                            detail:[NSString stringWithFormat:@"%@ tabs=%lu", detail,
                                                                              static_cast<unsigned long>(
                                                                                  self.window.tabbedWindows.count)]];
                               }];
                    }];
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    (void)webView;
    NSURL *URL = navigationAction.request.URL;
    // Only the reader page itself may load in the main frame; the page never
    // navigates anywhere else, and subframes are refused by its CSP. A link
    // in a deck reaches the host as a "link" message, never as navigation.
    const BOOL reader = IsAppURL(URL) && [URL.path isEqualToString:@"/reader.html"] &&
                        navigationAction.targetFrame.isMainFrame;
    decisionHandler(reader ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    (void)webView;
    const BOOL allow = IsAppURL(navigationResponse.response.URL) &&
                       navigationResponse.canShowMIMEType;
    decisionHandler(allow ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    (void)webView;
    if (_smokeCompletion != nil) {
        [self finishSmoke:NO detail:@"the WebKit web content process exited"];
        return;
    }
    // A deck that keeps crashing the web content process must not trap the
    // window in a reload loop: three recoveries a minute, then it stays.
    const NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    if (_recoveriesInWindow == 0 || now - _recoveryWindowStart > 60.0) {
        _recoveryWindowStart = now;
        _recoveriesInWindow = 0;
    }
    _recoveriesInWindow += 1;
    if (_recoveriesInWindow > 3) {
        return;
    }
    [self loadReader];
}

#pragma mark - WKUIDelegate

- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)navigationAction
                    windowFeatures:(WKWindowFeatures *)windowFeatures {
    (void)webView;
    (void)configuration;
    (void)navigationAction;
    (void)windowFeatures;
    return nil;
}

- (void)webView:(WKWebView *)webView
    runJavaScriptAlertPanelWithMessage:(NSString *)message
                      initiatedByFrame:(WKFrameInfo *)frame
                     completionHandler:(void (^)(void))completionHandler {
    (void)webView;
    (void)message;
    (void)frame;
    completionHandler();
}

- (void)webView:(WKWebView *)webView
    runJavaScriptConfirmPanelWithMessage:(NSString *)message
                        initiatedByFrame:(WKFrameInfo *)frame
                       completionHandler:(void (^)(BOOL result))completionHandler {
    (void)webView;
    (void)message;
    (void)frame;
    completionHandler(NO);
}

- (void)webView:(WKWebView *)webView
    runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt
                              defaultText:(NSString *)defaultText
                         initiatedByFrame:(WKFrameInfo *)frame
                        completionHandler:(void (^)(NSString *result))completionHandler {
    (void)webView;
    (void)prompt;
    (void)defaultText;
    (void)frame;
    completionHandler(nil);
}

- (void)webView:(WKWebView *)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
              initiatedByFrame:(WKFrameInfo *)frame
             completionHandler:(void (^)(NSArray<NSURL *> *URLs))completionHandler {
    (void)webView;
    (void)parameters;
    (void)frame;
    completionHandler(nil);
}

- (void)webView:(WKWebView *)webView
    requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
                          initiatedByFrame:(WKFrameInfo *)frame
                                      type:(WKMediaCaptureType)type
                           decisionHandler:(void (^)(WKPermissionDecision decision))decisionHandler {
    (void)webView;
    (void)origin;
    (void)frame;
    (void)type;
    decisionHandler(WKPermissionDecisionDeny);
}

@end
