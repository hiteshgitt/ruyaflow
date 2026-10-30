import { describe, expect, it } from "vitest";
import {
  cleanFileName,
  formatBytes,
  opensInline,
  sniffAttachmentType,
  sniffDocumentType,
} from "./uploads";

const bytes = (...v: number[]) => new Uint8Array(v);

describe("sniffAttachmentType", () => {
  it("recognises allowed types by content, not name", () => {
    expect(sniffAttachmentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      "image/png",
    );
    expect(sniffAttachmentType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffAttachmentType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("image/gif");
    expect(
      sniffAttachmentType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)),
    ).toBe("image/webp");
    expect(sniffAttachmentType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
  });

  it("refuses SVG, HTML, RIFF that isn't WebP and empty files", () => {
    expect(sniffAttachmentType(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffAttachmentType(new TextEncoder().encode("<!doctype html>"))).toBeNull();
    expect(
      sniffAttachmentType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20)),
    ).toBeNull();
    expect(sniffAttachmentType(bytes())).toBeNull();
  });
});

describe("cleanFileName", () => {
  it("strips paths, quotes and control characters", () => {
    expect(cleanFileName("../../etc/pass\u0000wd")).toBe("passwd");
    expect(cleanFileName('C:\\shots\\"hero".png')).toBe("hero.png");
    expect(cleanFileName("   ")).toBe("attachment");
  });
});

it("formats sizes", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(2048)).toBe("2 KB");
  expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
});

describe("sniffDocumentType", () => {
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  it("accepts Office files only when zip bytes and extension agree", () => {
    expect(sniffDocumentType(zip, "Plan.DOCX")).toContain("wordprocessingml");
    expect(sniffDocumentType(zip, "sitemap.xlsx")).toContain("spreadsheetml");
    expect(sniffDocumentType(zip, "macro.docm")).toBeNull();
    expect(sniffDocumentType(zip, "archive.zip")).toBeNull();
    expect(sniffDocumentType(new TextEncoder().encode("hello"), "fake.docx")).toBeNull();
  });
  it("still accepts PDFs and images", () => {
    expect(sniffDocumentType(new TextEncoder().encode("%PDF-1.7"), "brief.docx")).toBe(
      "application/pdf",
    );
  });
  it("only renders images and PDFs inline", () => {
    expect(opensInline("application/pdf")).toBe(true);
    expect(
      opensInline("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ).toBe(false);
  });
});
