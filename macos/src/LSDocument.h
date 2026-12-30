#pragma once

#import <AppKit/AppKit.h>

#include "core/DeckUrl.h"

#include <string>

NS_ASSUME_NONNULL_BEGIN

extern NSString *const LSDocumentTypeName;

// One read-only deck per window. The document keeps the deck the core opened
// and answers the reader's deck addresses for its own tab id and generation
// only; a newer read of the file bumps the generation.
@interface LSDocument : NSDocument

@property(nonatomic, readonly) BOOL hasSourceFile;
@property(nonatomic, readonly) unsigned tabId;
@property(nonatomic, readonly) unsigned generation;
@property(nonatomic, readonly) NSUInteger lastCoreMilliseconds;

// Up to ten recent paths in NSUserDefaults, newest first.
+ (NSArray<NSString *> *)recentPaths;
+ (void)clearRecent;
// The slide each deck was left on (docs/HOST.md, "Reading positions").
- (void)rememberSlide:(unsigned)slide;
+ (void)savePlaces;
+ (void)clearPlaces;

// The message for the reader, as JSON text: "document", "fallback", or
// "empty" (docs/HOST.md, "Messages").
- (NSString *)readerPayloadJSON;
- (BOOL)isRenderable;

// The body of a deck address, or NO for 404. contentType is set on success.
- (BOOL)answerDeckRequest:(const leanslides::core::DeckRequest &)request
                     body:(std::string &)body
              contentType:(std::string &)contentType;

- (void)reloadFromDisk;

@end

NS_ASSUME_NONNULL_END
