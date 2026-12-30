#import "LSAppDelegate.h"

#import "LSDocument.h"
#import "LSDocumentController.h"
#import "LSDocumentWindowController.h"
#import "LSText.h"
#import "LSTiming.h"

#include <cstdio>
#include <cstdlib>

namespace {

NSMenuItem *MenuItem(NSString *title, SEL action, NSString *keyEquivalent, id target) {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title
                                                 action:action
                                          keyEquivalent:keyEquivalent];
    item.target = target;
    return item;
}

}  // namespace

@interface LSAppDelegate () {
    BOOL _smokeTesting;
    NSString *_smokePath;
    NSArray<NSString *> *_commandLinePaths;
    long _exitAfterRenderMs;
    BOOL _renderSeen;
}
@end

@implementation LSAppDelegate

- (instancetype)init {
    self = [super init];
    if (self != nil) {
        _exitAfterRenderMs = -1;
        [self parseCommandLine];
    }
    return self;
}

- (BOOL)smokeTesting {
    return _smokeTesting;
}

- (void)parseCommandLine {
    NSArray<NSString *> *arguments = NSProcessInfo.processInfo.arguments;
    NSMutableArray<NSString *> *paths = [NSMutableArray array];
    BOOL pathsOnly = NO;
    for (NSUInteger index = 1; index < arguments.count; ++index) {
        NSString *argument = arguments[index];
        if (!pathsOnly && [argument isEqualToString:@"--smoke-test"] &&
            index + 1 < arguments.count) {
            _smokeTesting = YES;
            _smokePath = arguments[++index];
            continue;
        }
        if (!pathsOnly && [argument isEqualToString:@"--"]) {
            pathsOnly = YES;
            continue;
        }
        if (!pathsOnly && [argument hasPrefix:@"--exit-after-render="]) {
            _exitAfterRenderMs = LSParseExitAfterRender(argument);
            continue;
        }
        if (!pathsOnly && [argument hasPrefix:@"-"]) {
            // --trace-timing, and AppKit's own -Key value pairs, which
            // NSUserDefaults reads itself.
            if (![argument hasPrefix:@"--"] && index + 1 < arguments.count) {
                ++index;
            }
            continue;
        }
        [paths addObject:argument];
    }
    _commandLinePaths = [paths copy];
}

// The reader handles its own shortcuts with Command on macOS, so the menus
// only add what AppKit must own.
- (void)installMainMenu {
    NSMenu *mainMenu = [[NSMenu alloc] initWithTitle:@""];

    NSMenuItem *applicationRoot = [[NSMenuItem alloc] initWithTitle:@"LeanSlides"
                                                            action:nil
                                                     keyEquivalent:@""];
    NSMenu *applicationMenu = [[NSMenu alloc] initWithTitle:@"LeanSlides"];
    [applicationMenu addItem:MenuItem(LSText(@"about"),
                                      @selector(orderFrontStandardAboutPanel:), @"", NSApp)];
    [applicationMenu addItem:NSMenuItem.separatorItem];
    NSMenuItem *services = [[NSMenuItem alloc] initWithTitle:LSText(@"services") action:nil keyEquivalent:@""];
    services.submenu = [[NSMenu alloc] initWithTitle:LSText(@"services")];
    NSApp.servicesMenu = services.submenu;
    [applicationMenu addItem:services];
    [applicationMenu addItem:NSMenuItem.separatorItem];
    [applicationMenu addItem:MenuItem(LSText(@"hide"), @selector(hide:), @"h", NSApp)];
    NSMenuItem *hideOthers = MenuItem(LSText(@"hideOthers"), @selector(hideOtherApplications:), @"h", NSApp);
    hideOthers.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [applicationMenu addItem:hideOthers];
    [applicationMenu addItem:MenuItem(LSText(@"showAll"), @selector(unhideAllApplications:), @"", NSApp)];
    [applicationMenu addItem:NSMenuItem.separatorItem];
    [applicationMenu addItem:MenuItem(LSText(@"quit"), @selector(terminate:), @"q", NSApp)];
    applicationRoot.submenu = applicationMenu;
    [mainMenu addItem:applicationRoot];

    NSMenuItem *fileRoot = [[NSMenuItem alloc] initWithTitle:LSText(@"file") action:nil keyEquivalent:@""];
    NSMenu *fileMenu = [[NSMenu alloc] initWithTitle:LSText(@"file")];
    [fileMenu addItem:MenuItem(LSText(@"open"), @selector(openDocument:), @"o",
                               NSDocumentController.sharedDocumentController)];
    [fileMenu addItem:NSMenuItem.separatorItem];
    [fileMenu addItem:MenuItem(LSText(@"close"), @selector(performClose:), @"w", nil)];
    fileRoot.submenu = fileMenu;
    [mainMenu addItem:fileRoot];

    NSMenuItem *editRoot = [[NSMenuItem alloc] initWithTitle:LSText(@"edit") action:nil keyEquivalent:@""];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:LSText(@"edit")];
    [editMenu addItem:MenuItem(LSText(@"copy"), @selector(copy:), @"c", nil)];
    [editMenu addItem:MenuItem(LSText(@"selectAll"), @selector(selectAll:), @"a", nil)];
    editRoot.submenu = editMenu;
    [mainMenu addItem:editRoot];

    NSMenuItem *windowRoot = [[NSMenuItem alloc] initWithTitle:LSText(@"window") action:nil keyEquivalent:@""];
    NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:LSText(@"window")];
    [windowMenu addItem:MenuItem(LSText(@"minimize"), @selector(performMiniaturize:), @"m", nil)];
    [windowMenu addItem:MenuItem(LSText(@"zoom"), @selector(performZoom:), @"", nil)];
    [windowMenu addItem:NSMenuItem.separatorItem];
    [windowMenu addItem:MenuItem(LSText(@"bringAllToFront"), @selector(arrangeInFront:), @"", NSApp)];
    windowRoot.submenu = windowMenu;
    // AppKit adds the window tab items (Show Next Tab, Merge All Windows)
    // to the Windows menu.
    NSApp.windowsMenu = windowMenu;
    [mainMenu addItem:windowRoot];

    NSApp.mainMenu = mainMenu;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    (void)notification;
    if (_smokeTesting) {
        NSApp.activationPolicy = NSApplicationActivationPolicyAccessory;
        [self beginSmokeTest];
        return;
    }
    [NSApp activateIgnoringOtherApps:YES];
    if (_commandLinePaths.count > 0) {
        for (NSString *path in _commandLinePaths) {
            [self openURL:[NSURL fileURLWithPath:path]];
        }
        return;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
      if (NSDocumentController.sharedDocumentController.documents.count == 0) {
          [self openStartWindow];
      }
    });
}

// Finder, Open With and the Dock.
- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)URLs {
    (void)application;
    if (_smokeTesting) {
        return;
    }
    for (NSURL *URL in URLs) {
        [self openURL:URL];
    }
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    (void)sender;
    if (!flag) {
        NSArray<NSDocument *> *documents = NSDocumentController.sharedDocumentController.documents;
        if (documents.count == 0) {
            [self openStartWindow];
        } else {
            for (NSDocument *document in documents) {
                [document showWindows];
            }
        }
    }
    return YES;
}

- (BOOL)applicationShouldOpenUntitledFile:(NSApplication *)sender {
    (void)sender;
    return NO;
}

- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app {
    (void)app;
    return YES;
}

- (void)openStartWindow {
    LSDocument *document = [[LSDocument alloc] init];
    [NSDocumentController.sharedDocumentController addDocument:document];
    [document makeWindowControllers];
    [document showWindows];
}

- (void)closeStartDocuments {
    for (NSDocument *document in [NSDocumentController.sharedDocumentController.documents copy]) {
        if ([document isKindOfClass:LSDocument.class] && ![(LSDocument *)document hasSourceFile]) {
            [document close];
        }
    }
}

- (void)openURL:(NSURL *)URL {
    [NSDocumentController.sharedDocumentController
        openDocumentWithContentsOfURL:URL
                              display:YES
                    completionHandler:^(NSDocument *document, BOOL wasOpen, NSError *error) {
                      (void)wasOpen;
                      if (error != nil || document == nil) {
                          if (error != nil) {
                              [NSApp presentError:error];
                          }
                          if (NSDocumentController.sharedDocumentController.documents.count == 0) {
                              [self openStartWindow];
                          }
                          return;
                      }
                      [self closeStartDocuments];
                    }];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    (void)notification;
    [LSDocument savePlaces];
}

- (void)documentDidRender {
    if (_renderSeen) {
        return;
    }
    _renderSeen = YES;
    if (_exitAfterRenderMs < 0) {
        return;
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, _exitAfterRenderMs * NSEC_PER_MSEC),
                   dispatch_get_main_queue(), ^{
                     [NSApp terminate:nil];
                   });
}

#pragma mark - Smoke test

- (void)beginSmokeTest {
    if (_smokePath.length == 0) {
        [self finishSmokeTest:NO detail:@"--smoke-test requires a presentation path"];
        return;
    }
    // The whole check, including a hung web process, ends within 30 s.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC), dispatch_get_main_queue(),
                   ^{
                     [self finishSmokeTest:NO detail:@"timed out before the smoke check finished"];
                   });
    NSURL *URL = [NSURL fileURLWithPath:_smokePath];
    [NSDocumentController.sharedDocumentController
        openDocumentWithContentsOfURL:URL
                              display:YES
                    completionHandler:^(NSDocument *document, BOOL wasOpen, NSError *error) {
                      (void)wasOpen;
                      if (error != nil || document == nil) {
                          NSString *detail = error.localizedDescription;
                          [self finishSmokeTest:NO
                                         detail:detail != nil ? detail : @"the deck did not open"];
                          return;
                      }
                      LSDocumentWindowController *controller =
                          (LSDocumentWindowController *)document.windowControllers.firstObject;
                      if (![controller isKindOfClass:LSDocumentWindowController.class]) {
                          [self finishSmokeTest:NO detail:@"the reader window was not created"];
                          return;
                      }
                      [controller runSmokeCheckWithCompletion:^(BOOL success, NSString *detail) {
                        [self finishSmokeTest:success detail:detail];
                      }];
                    }];
}

- (void)finishSmokeTest:(BOOL)success detail:(NSString *)detail {
    FILE *stream = success ? stdout : stderr;
    const char *text = detail.UTF8String;
    std::fprintf(stream, "LeanSlides macOS smoke: %s: %s\n", success ? "PASS" : "FAIL",
                 text != nullptr ? text : "unknown");
    std::fflush(stream);
    std::exit(success ? EXIT_SUCCESS : EXIT_FAILURE);
}

@end
