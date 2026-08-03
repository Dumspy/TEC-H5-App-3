import QRCode from "qrcode";

export async function renderTerminalQr(value: string): Promise<string[]> {
  // qrcode's UTF-8 renderer combines two module rows per terminal row and
  // requires an even margin. An odd margin causes its renderer to construct
  // an Array with a fractional length.
  const qr = await QRCode.toString(value, {
    type: "utf8",
    errorCorrectionLevel: "L",
    margin: 2,
  });

  return qr.trimEnd().split("\n");
}
