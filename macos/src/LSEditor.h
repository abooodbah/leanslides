#pragma once

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// "Open in editor": PowerPoint when installed, then Keynote, otherwise
// "none", and the reader says neither is installed. The file is handed to
// the editor by Launch Services; LeanSlides fetches nothing.
@interface LSEditor : NSObject

@property(class, nonatomic, readonly) LSEditor *shared;
// "powerpoint", "keynote", or "none", as the reader's editor.<kind> strings.
@property(nonatomic, readonly, copy) NSString *kind;
// The English label, for the host message; the reader words its own.
@property(nonatomic, readonly, copy) NSString *label;

// Looks again, for an editor installed or removed while LeanSlides runs.
- (void)resolve;
- (void)openFileURL:(NSURL *)fileURL
         completion:(void (^)(NSString *_Nullable message, NSString *tone))completion;

@end

NS_ASSUME_NONNULL_END
