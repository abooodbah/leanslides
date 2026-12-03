#pragma once

#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

@class LSDocument;

// One window, one WKWebView showing the shared reader (assets/reader.html)
// from leanslides://app/. Documents group as system window tabs.
@interface LSDocumentWindowController : NSWindowController

- (instancetype)initWithDocument:(LSDocument *)document;
- (void)documentContentDidChange;
- (void)showStatus:(NSString *)message tone:(NSString *)tone;
- (void)sendTheme;
- (void)applyWindowTheme:(NSString *)theme;
- (void)runSmokeCheckWithCompletion:(void (^)(BOOL success, NSString *detail))completion;

@end

NS_ASSUME_NONNULL_END
