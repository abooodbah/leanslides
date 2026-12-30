#pragma once

#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

@class LSDocument;

extern NSString *const LSAppScheme;

// Answers leanslides://app/ for one window: reader assets from the bundle's
// Resources/assets, and leanslides://app/deck/<tab>/<generation>/... from the
// window's document (docs/HOST.md, "What the host serves"). Anything else,
// and any method but GET, is a 404. Nothing is read from disk outside the
// asset folder; the deck itself was read once, by the core.
@interface LSSchemeHandler : NSObject <WKURLSchemeHandler>

- (instancetype)initWithAssetRoot:(NSURL *)assetRoot NS_DESIGNATED_INITIALIZER;
- (instancetype)init NS_UNAVAILABLE;

// The window's document. Deck addresses are a 404 until there is one.
@property(nonatomic, weak, nullable) LSDocument *document;

// For the smoke test: when set, the handler keeps the path (below
// leanslides://app/) of every request it answers with 200. WebKit leaves
// custom-scheme loads out of the page's resource timing, so the probe asks
// the host what the reader fetched.
@property(nonatomic) BOOL recordsRequests;
@property(nonatomic, readonly) NSArray<NSString *> *answeredPaths;

@end

NS_ASSUME_NONNULL_END
