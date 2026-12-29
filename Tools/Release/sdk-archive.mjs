import { crc32 } from "node:zlib";

// 固定 ustar 字段、文件顺序和 gzip 的未压缩块边界，避免系统归档工具引入用户、时间和平台差异。
export function archive(entries) {
  const tar = [];
  for (const name of Object.keys(entries).sort()) {
    const bytes = Buffer.from(entries[name].replaceAll("\r\n", "\n"));
    const header = Buffer.alloc(512);
    const octal = (offset, width, number) => header.write(number.toString(8).padStart(width - 1, "0"), offset, "ascii");
    if (!/^[\w./-]{1,90}$/.test(name)) throw new Error("无效 SDK 文件名 " + name);
    header.write("package/" + name, "ascii");
    octal(100, 8, 0o644);
    octal(108, 8, 0);
    octal(116, 8, 0);
    octal(124, 12, bytes.length);
    octal(136, 12, 0);
    header.fill(32, 148, 156);
    header.write("0", 156, "ascii");
    header.write("ustar\0" + "00", 257, "ascii");
    const checksum = header.reduce((total, byte) => total + byte, 0);
    header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
    tar.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  const raw = Buffer.concat([...tar, Buffer.alloc(1024)]);
  const gzip = [Buffer.from("1f8b08000000000000ff", "hex")];
  for (let start = 0; start < raw.length; start += 65535) {
    const block = raw.subarray(start, start + 65535);
    const prefix = Buffer.alloc(5);
    prefix[0] = Number(start + block.length === raw.length);
    prefix.writeUInt16LE(block.length, 1);
    prefix.writeUInt16LE(65535 - block.length, 3);
    gzip.push(prefix, block);
  }
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc32(raw));
  trailer.writeUInt32LE(raw.length, 4);
  return Buffer.concat([...gzip, trailer]);
}
