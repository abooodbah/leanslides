#include "core/Places.h"

namespace leanslides::core {

// Declarations for the tests of the next change: nothing is remembered yet.
void PlaceStore::Load(std::string_view) {}
std::string PlaceStore::Serialize() const { return {}; }
std::optional<std::uint32_t> PlaceStore::Get(const PlaceKeys&) const { return std::nullopt; }
bool PlaceStore::Set(const PlaceKeys&, std::uint32_t, std::uint64_t) { return false; }

}  // namespace leanslides::core
