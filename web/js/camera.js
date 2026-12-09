/**
 * Webcam vía getUserMedia, con cámara frontal (en espejo) o trasera.
 * Requiere HTTPS (o localhost) y, en iOS, que se llame tras un toque.
 */

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.facing = "user";
  }

  /** La frontal se ve como un espejo; la trasera, tal cual. */
  get mirror() {
    return this.facing === "user";
  }

  get ready() {
    const v = this.video;
    return v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0;
  }

  async start(facing = this.facing) {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Este navegador no permite usar la cámara (se necesita HTTPS).");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    this.facing = facing;
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  async toggle() {
    await this.start(this.facing === "user" ? "environment" : "user");
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}
