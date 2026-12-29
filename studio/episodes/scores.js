import { films } from "./films.js";

// Original eight-second film scores are embedded in their movies. Every
// longer cut has its own musical performance with the same points of contact.
export const lengths = [8, 12, 15];
const native = Object.fromEntries(
  Object.entries(films).map(([id, f]) => [
    id,
    { name: f.score, seconds: 8, file: id + ".mp4" },
  ]),
);
const themes = {
  ...native,
  match: { name: "In orbit" },
  type: { name: "Letterpress" },
  data: { name: "Counting time" },
};
export const directorTracks = Object.fromEntries(
  Object.entries(themes).flatMap(([skill, { name }]) => {
    const film = Object.hasOwn(films, skill);
    return lengths
      .filter((seconds) => !film || seconds !== 8)
      .map((seconds) => {
        const id = skill + seconds;
        return [
          id,
          {
            name,
            skill,
            seconds,
            file: "score-" + id + ".m4a",
            ...(film && { film: skill }),
          },
        ];
      });
  }),
);
export const tracks = { ...native, ...directorTracks };
export const trackIds = Object.keys(tracks);
export const trackLabel = (id) =>
  tracks[id].name + " · " + tracks[id].seconds + "s";
export function defaultTrack(skill, seconds, fallback) {
  const key = skill + seconds;
  if (Object.hasOwn(directorTracks, key)) return key;
  return Object.hasOwn(directorTracks, fallback + seconds)
    ? fallback + seconds
    : fallback;
}
