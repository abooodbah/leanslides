#pragma once

// The remembered places: the slide each deck was left on. The rules are in
// docs/HOST.md, "Reading positions". Hosts read and write the text; this
// class keeps the rules in one place for all of them, and the core tests
// check them. Only two hashes, a slide number and a time are kept: no file
// name, no path, and nothing from the slides.

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace leanslides::core {

constexpr std::size_t kMaximumPlaces = 1000;
constexpr std::size_t kMaximumPlacesTextBytes = 256 * 1024;
// Past any slide LeanSlides opens (Limits::maximumSlides).
constexpr std::uint32_t kMaximumPlaceSlide = 99999;

// What a deck is known by. Both are 16 lowercase hexadecimal digits.
struct PlaceKeys {
    // A hash of the file's list of parts (names, sizes and checksums). The
    // same deck under another name or in another folder has the same one; an
    // edited deck does not.
    std::string content;
    // A hash of the file name with the date the deck was created and its
    // author, which editing does not change. Empty when the deck does not
    // say when it was created.
    std::string name;
};

class PlaceStore final {
public:
    // Reads saved text. Lines that do not follow the rules are dropped, a
    // later line for the same deck wins, and only the newest kMaximumPlaces
    // are kept. Text past kMaximumPlacesTextBytes is ignored.
    void Load(std::string_view text);

    // One "<content key>\t<name key or ->\t<slide>\t<seconds>\n" line per
    // deck, oldest first.
    std::string Serialize() const;

    // The slide, from 0: that of the deck with this content, or else of the
    // newest entry with this name key.
    std::optional<std::uint32_t> Get(const PlaceKeys& keys) const;

    // Remembers a slide. Returns true when there is something new to write.
    // A deck that never left its first slide is not recorded.
    bool Set(const PlaceKeys& keys, std::uint32_t slide, std::uint64_t seconds);

    void Clear() { entries_.clear(); }
    std::size_t Size() const { return entries_.size(); }

private:
    struct Entry {
        PlaceKeys keys;
        std::uint32_t slide = 0;
        std::uint64_t seconds = 0;
    };
    const Entry* Find(const PlaceKeys& keys) const;
    void Put(Entry entry);
    std::vector<Entry> entries_;  // oldest first
};

}  // namespace leanslides::core
