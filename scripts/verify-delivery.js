import { verifyDelivery } from "../src/episodes/proof.js";

const [dir, manifestSha256, ...rest] = process.argv.slice(2);
if (
  !dir ||
  rest.length ||
  (manifestSha256 && !/^[0-9a-f]{64}$/.test(manifestSha256))
) {
  console.error(
    "Usage: node scripts/verify-delivery.js <extracted-channel-directory> [expected-manifest-sha256]",
  );
  process.exitCode = 2;
} else {
  try {
    const match = await verifyDelivery(dir, { manifestSha256 });
    console.log("The video, cover, captions and post match the manifest.");
    if (!manifestSha256)
      console.log(
        "No independent manifest fingerprint supplied. Only internal consistency was checked.",
      );
    console.log("Manifest SHA-256 " + match.manifestSha256);
    console.log("Video SHA-256 " + match.videoSha256);
  } catch (error) {
    console.error("Verification failed. " + error.message);
    process.exitCode = 1;
  }
}
