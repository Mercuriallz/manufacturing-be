// PK bigint diekspos sebagai string di API (BE spec §4.1). Import paling awal di main.ts / worker.ts / test.
declare global {
  interface BigInt {
    toJSON(): string;
  }
}
if (!BigInt.prototype.toJSON) {
  BigInt.prototype.toJSON = function toJSON(this: bigint) {
    return this.toString();
  };
}
export {};
