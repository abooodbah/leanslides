#include "core/Places.h"

#include <algorithm>
#include <utility>

namespace leanslides::core {
namespace {

bool IsKey(std::string_view key) {
    return key.size() == 16 && key.find_first_not_of("0123456789abcdef") == std::string_view::npos;
}

// A decimal number with no sign, of at most `digits` digits.
std::optional<std::uint64_t> ParseNumber(std::string_view text, std::size_t digits) {
    if (text.empty() || text.size() > digits ||
        text.find_first_not_of("0123456789") != std::string_view::npos) {
        return std::nullopt;
    }
    std::uint64_t value = 0;
    for (const char digit : text) {
        value = value * 10 + static_cast<std::uint64_t>(digit - '0');
    }
    return value;
}

// The next piece of `text` up to `separator`, which is taken off.
std::string_view Take(std::string_view& text, char separator) {
    const std::size_t end = text.find(separator);
    const std::string_view piece = text.substr(0, end);
    text = end == std::string_view::npos ? std::string_view{} : text.substr(end + 1);
    return piece;
}

}  // namespace

void PlaceStore::Load(std::string_view text) {
    entries_.clear();
    text = text.substr(0, kMaximumPlacesTextBytes);
    while (!text.empty()) {
        std::string_view line = Take(text, '\n');
        if (std::count(line.begin(), line.end(), '\t') != 3) {
            continue;
        }
        const std::string_view content = Take(line, '\t');
        const std::string_view name = Take(line, '\t');
        const auto slide = ParseNumber(Take(line, '\t'), 5);
        const auto seconds = ParseNumber(line, 12);
        if (IsKey(content) && (name == "-" || IsKey(name)) && slide && seconds) {
            Put({{std::string(content), name == "-" ? std::string() : std::string(name)},
                 static_cast<std::uint32_t>(*slide), *seconds});
        }
    }
}

std::string PlaceStore::Serialize() const {
    std::string text;
    for (const Entry& entry : entries_) {
        text += entry.keys.content;
        text += '\t';
        text += entry.keys.name.empty() ? "-" : entry.keys.name;
        text += '\t';
        text += std::to_string(entry.slide);
        text += '\t';
        text += std::to_string(entry.seconds);
        text += '\n';
    }
    return text;
}

const PlaceStore::Entry* PlaceStore::Find(const PlaceKeys& keys) const {
    const Entry* named = nullptr;
    for (auto entry = entries_.rbegin(); entry != entries_.rend(); ++entry) {
        if (entry->keys.content == keys.content) {
            return &*entry;
        }
        if (named == nullptr && !keys.name.empty() && entry->keys.name == keys.name) {
            named = &*entry;
        }
    }
    return named;
}

std::optional<std::uint32_t> PlaceStore::Get(const PlaceKeys& keys) const {
    const Entry* entry = IsKey(keys.content) ? Find(keys) : nullptr;
    return entry == nullptr ? std::nullopt : std::optional<std::uint32_t>(entry->slide);
}

bool PlaceStore::Set(const PlaceKeys& keys, std::uint32_t slide, std::uint64_t seconds) {
    if (!IsKey(keys.content) || (!keys.name.empty() && !IsKey(keys.name)) || slide > kMaximumPlaceSlide) {
        return false;
    }
    const Entry* known = Find(keys);
    if (known == nullptr && slide == 0) {
        return false;
    }
    if (known != nullptr && known == &entries_.back() && known->keys.content == keys.content &&
        known->keys.name == keys.name && known->slide == slide) {
        return false;
    }
    Put({keys, slide, seconds});
    return true;
}

// Kept in the order they were saved, so the oldest is first; a clock that was
// set back changes nothing.
void PlaceStore::Put(Entry entry) {
    entries_.erase(std::remove_if(entries_.begin(), entries_.end(),
                                  [&entry](const Entry& other) {
                                      return other.keys.content == entry.keys.content;
                                  }),
                   entries_.end());
    entries_.push_back(std::move(entry));
    if (entries_.size() > kMaximumPlaces) {
        entries_.erase(entries_.begin(),
                       entries_.begin() + static_cast<std::ptrdiff_t>(entries_.size() - kMaximumPlaces));
    }
}

}  // namespace leanslides::core
