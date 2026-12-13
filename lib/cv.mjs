// Turn an uploaded CV into plain text. A CV is usually a PDF, so PDF is the
// case that has to work; text and markdown are free.

const TEXT_EXT = /\.(txt|md|markdown|csv|json)$/i;

export async function cvToText({ name = '', base64 = '' }) {
  if (!base64) return { ok: false, reason: 'no file data' };
  const buf = Buffer.from(base64, 'base64');
  if (!buf.length) return { ok: false, reason: 'the file was empty' };
  if (buf.length > 6 * 1024 * 1024) return { ok: false, reason: 'the file is larger than 6 MB' };

  const isPdf = /\.pdf$/i.test(name) || buf.subarray(0, 5).toString('latin1') === '%PDF-';
  if (isPdf) {
    try {
      const { PDFParse } = await import('pdf-parse');
      const parser = new PDFParse({ data: new Uint8Array(buf) });
      const res = await parser.getText();
      await parser.destroy?.();
      const text = String(res.text || '').replace(/\n-- \d+ of \d+ --\n?/g, '\n').trim();
      if (text.length < 80) {
        return { ok: false, reason: 'this PDF has no text layer, so it looks like a scan. Paste the text instead.' };
      }
      return { ok: true, text, kind: 'pdf' };
    } catch (err) {
      return { ok: false, reason: `could not read that PDF (${err.message})` };
    }
  }
  if (TEXT_EXT.test(name) || !name) {
    const text = buf.toString('utf8').replace(/\u0000/g, '').trim();
    if (text.length < 40) return { ok: false, reason: 'that file has almost no text in it' };
    return { ok: true, text, kind: 'text' };
  }
  return { ok: false, reason: 'only PDF, TXT and MD files are read. Paste the text for anything else.' };
}
