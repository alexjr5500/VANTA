/** A capture request cannot outlive the preview/session that requested it. */
export class CaptureLifetime {
  private epoch = 0;
  snapshot() { return this.epoch; }
  isCurrent(epoch: number) { return this.epoch === epoch; }
  invalidate() { ++this.epoch; }
  assertCurrent(epoch: number) {
    if (!this.isCurrent(epoch)) throw new Error('Media capture cancelled');
  }
  accept(epoch: number, stream: Pick<MediaStream, 'getTracks'>) {
    if (!this.isCurrent(epoch)) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error('Media capture cancelled');
    }
  }
}
