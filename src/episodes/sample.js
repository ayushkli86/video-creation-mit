import { films, filmOutput } from "../../studio/episodes/films.js";
// The bundled study is synthetic. Its cue points are authored, not a transcription.
export const sampleCues = [
  { start: 0, end: 57, text: "Start with a single curve." },
  { start: 60, end: 115, text: "Turn it into a knot." },
  { start: 120, end: 175, text: "Let the light trace the shape." },
  { start: 180, end: 235, text: "Bring it back to the first frame." },
];

export const sampleEdits = [
  [
    "instagram",
    "Design a perfect loop",
    "One curve, one turn and a seamless loop. Save this study to try it in your next edit.",
  ],
  [
    "tiktok",
    "Find the first frame",
    "Watch the knot come back around. Can you spot the cut?",
  ],
  [
    "youtube",
    "How a motion loop works",
    "A motion study in four steps, from the first curve to the closing frame.",
  ],
  [
    "x",
    "Kinetic loop",
    "A simple way to close a loop in motion design. Match the pose, the light and the speed on both sides of the cut.",
  ],
].map(([channel, title, post]) => ({
  type: "edit",
  channel,
  changes: { title, post, y: 0.165 },
}));

// Authored captions and motion for the synthetic Signal Bloom study.
export const signalCues = [
  { start: 0, end: 53, text: "A single signal splits into light." },
  { start: 60, end: 112, text: "Follow the path of a filament." },
  { start: 120, end: 172, text: "The strands fold into a bloom." },
  { start: 180, end: 238, text: "One turn brings us home." },
];
export const signalEdits = [
  [
    "instagram",
    "Signal Bloom",
    "Light in motion. An eight-second study in glass and color.",
  ],
  [
    "tiktok",
    "Follow the light",
    "Can you follow a single strand through the whole loop?",
  ],
  [
    "youtube",
    "A loop made of light",
    "Follow a ribbon of light through an eight-second motion study.",
  ],
  [
    "x",
    "Signal Bloom",
    "A motion study. Glass filaments trace a continuous path in a loop.",
  ],
].map(([channel, title, post]) => ({
  type: "edit",
  channel,
  changes: {
    title,
    post,
    x: 0.5,
    y: 0.16,
    style: {
      font: "Studio",
      color: "#f8f6ff",
      backing: "#0b0925",
      backgroundOpacity: 0,
    },
    keys: [
      {
        frame: 0,
        x: 0.5,
        y: 0.165,
        scale: 1.35,
        opacity: 1,
        curve: [0.19, 0.86, 0.27, 1],
      },
      {
        frame: 36,
        x: 0.5,
        y: 0.148,
        scale: 1.43,
        opacity: 1,
        curve: [0.28, 0.07, 0.64, 1],
      },
      {
        frame: 79,
        x: 0.5,
        y: 0.154,
        scale: 1.38,
        opacity: 1,
        curve: [0.36, 0, 0.81, 0.65],
      },
      {
        frame: 89,
        x: 0.5,
        y: 0.142,
        scale: 1.32,
        opacity: 0,
        curve: [0, 0, 1, 1],
      },
    ],
  },
}));
function study(title, lines, posts, ink, position, focusX = 0.5) {
  const cues = lines.map((text, i) => ({
    text,
    start: i * 60,
    end: (i + 1) * 60 - 5,
  }));
  const edits = Object.entries(posts).map(([channel, post]) => {
    const y = channel === "x" ? 0.17 : position;
    return {
      type: "edit",
      channel,
      changes: {
        title,
        post,
        x: 0.5,
        y,
        focusX: channel === "x" ? 0.5 : focusX,
        style: {
          font: "Studio",
          color: ink,
          backing: "#101010",
          backgroundOpacity: 0,
        },
        keys: [
          {
            frame: 0,
            x: 0.5,
            y: y + 0.014,
            scale: 1.45,
            opacity: 1,
            curve: [0.19, 0.86, 0.27, 1],
          },
          {
            frame: 62,
            x: 0.5,
            y,
            scale: 1.58,
            opacity: 1,
            curve: [0.22, 0.04, 0.84, 1],
          },
          {
            frame: 89,
            x: 0.5,
            y: y - 0.012,
            scale: 1.6,
            opacity: 0,
            curve: [0, 0, 1, 1],
          },
        ],
      },
    };
  });
  return { cues, edits };
}

export const sampleContent = {
  ...Object.fromEntries(
    Object.entries(films).map(([clip, { cues }]) => [
      clip,
      {
        cues,
        edits: ["instagram", "tiktok", "youtube", "x"].map((channel) => ({
          type: "edit",
          channel,
          changes: filmOutput(clip, channel),
        })),
      },
    ]),
  ),
  signal: { cues: signalCues, edits: signalEdits },
  loop: { cues: sampleCues, edits: sampleEdits },
  daybreak: study(
    "Daybreak",
    [
      "First light across the ridge.",
      "A flock slips past the sun.",
      "The valley turns to amber.",
      "A quieter start to the day.",
    ],
    {
      instagram:
        "The first eight seconds of morning. An illustrated landscape in motion.",
      tiktok: "Look for the flock crossing the sun.",
      youtube: "Daybreak, an animated study in light and distance.",
      x: "A sunrise built from nine moving silhouettes and a synthesized score.",
    },
    "#fffae9",
    0.19,
  ),
  frequency: study(
    "Frequency",
    [
      "Start with a line.",
      "Bend it into a wave.",
      "Stack the echoes.",
      "Let the sound return.",
    ],
    {
      instagram: "An electronic loop in sea glass and light.",
      tiktok: "Follow one line through the wave.",
      youtube: "How a set of fine lines becomes a wave.",
      x: "A motion study built with 145 moving lines and an original score.",
    },
    "#eafff8",
    0.17,
  ),
  horizon: study(
    "Horizon",
    [
      "Far above the night side.",
      "A line of blue appears.",
      "First light reaches the clouds.",
      "The city lights fade.",
    ],
    {
      instagram: "Eight seconds of sunrise above a world made of light.",
      tiktok: "Watch the first light hit the clouds.",
      youtube:
        "Horizon, a synthetic view of the Earth at sunrise with an original score.",
      x: "An orbital sunrise made with code. The land, clouds, atmosphere and soundtrack are all generated locally.",
    },
    "#f5fcff",
    0.17,
    0.86,
  ),
};
