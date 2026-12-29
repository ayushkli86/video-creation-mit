import { films } from "./films.js";
// Public metadata shared by the library, the server and the scene builder.
export const studies = {
  signal: { name: "Signal Bloom", category: "Product reveal" },
  daybreak: { name: "Daybreak", category: "Cinematic" },
  frequency: { name: "Frequency", category: "Music visualizer" },
  loop: { name: "Kinetic loop", category: "Motion study" },
  horizon: { name: "Horizon", category: "Orbital film" },
  ...films,
};
export const studyIds = Object.keys(studies);
