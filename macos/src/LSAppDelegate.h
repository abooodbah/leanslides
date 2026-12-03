#pragma once

#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

// The application: menus, the command line, opening files from Finder, Open
// With and the Dock, and the --smoke-test, --trace-timing and
// --exit-after-render test hooks (src/windows/TestHooks.h). There is no
// update check, telemetry or account: nothing here uses the network.
@interface LSAppDelegate : NSObject <NSApplicationDelegate>

@property(nonatomic, readonly) BOOL smokeTesting;

- (void)installMainMenu;
// Opens a file from the reader's recent list or the open panel, replacing an
// empty start window.
- (void)openURL:(NSURL *)URL;
// Called by a window when the reader reports its first drawn slide.
- (void)documentDidRender;

@end

NS_ASSUME_NONNULL_END
