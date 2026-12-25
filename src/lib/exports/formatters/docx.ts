/**
 * DOCX (워드·한글). docx 패키지로 Markdown 과 같은 구조를 만든다.
 *  - 본문 글꼴: 맑은 고딕(East Asian) / Malgun Gothic(라틴), 한국어 언어 태그(ko-KR)
 *  - 바닥글: "스튜디오1216 · 생성 일시 2026.11.10 15:05 · 1 / 3"
 *  - 데모 내용은 보라색 상자로 표시
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IRunOptions,
} from "docx";
import { APP_NAME, type DocBlock, type ExportDocument, type Inline } from "../document";

export const DOCX_FONT = { ascii: "Malgun Gothic", hAnsi: "Malgun Gothic", eastAsia: "맑은 고딕", cs: "Malgun Gothic" } as const;

const COLOR = {
  title: "13235A",
  heading: "1A2F78",
  subheading: "1F3998",
  text: "0F1A33",
  muted: "5B6579",
  subtle: "8A93A6",
  accent: "2747B8",
  border: "D6DDE8",
  labelFill: "EEF2F8",
  quoteFill: "F5F7FB",
  demo: "7A3FD1",
  demoFill: "F2EBFD",
  warning: "B46A05",
  warningFill: "FDF3E2",
  success: "0F8A5F",
} as const;

/** A4, 여백 2cm (twip) */
const PAGE = { width: 11906, height: 16838, margin: 1134 } as const;
const TEXT_WIDTH = PAGE.width - PAGE.margin * 2;

type RunOpts = Omit<IRunOptions, "text" | "children">;

function run(text: string, opts: RunOpts = {}): TextRun {
  return new TextRun({ text, ...opts });
}

function inlineRuns(list: Inline[], base: RunOpts = {}): TextRun[] {
  return list
    .filter((i) => i.text)
    .map((i) =>
      run(i.bracket ? `[${i.text}]` : i.text, {
        ...base,
        bold: i.bold ?? base.bold,
        italics: i.italic ?? base.italics,
        color: i.tone === "muted" ? COLOR.muted : i.tone === "accent" ? COLOR.accent : base.color,
      }),
    );
}

function noticeParagraph(label: string, text: string, tone: "demo" | "warning"): Paragraph {
  const color = tone === "demo" ? COLOR.demo : COLOR.warning;
  const fill = tone === "demo" ? COLOR.demoFill : COLOR.warningFill;
  const side = { style: BorderStyle.SINGLE, size: 6, color, space: 4 } as const;
  return new Paragraph({
    shading: { type: ShadingType.CLEAR, fill, color: "auto" },
    border: { top: side, bottom: side, left: { ...side, size: 18 }, right: side },
    spacing: { before: 120, after: 160 },
    indent: { left: 120, right: 120 },
    children: [run(`${label}  `, { bold: true, color }), run(text, { color: COLOR.text })],
  });
}

function metaTable(rows: Array<{ label: string; value: string }>): Table {
  const line = { style: BorderStyle.SINGLE, size: 4, color: COLOR.border } as const;
  const labelWidth = 2300;
  return new Table({
    width: { size: TEXT_WIDTH, type: WidthType.DXA },
    columnWidths: [labelWidth, TEXT_WIDTH - labelWidth],
    borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
    rows: rows.map(
      (r) =>
        new TableRow({
          children: [
            new TableCell({
              width: { size: labelWidth, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: COLOR.labelFill, color: "auto" },
              margins: { top: 60, bottom: 60, left: 120, right: 120 },
              children: [new Paragraph({ spacing: { after: 0 }, children: [run(r.label, { bold: true, color: COLOR.heading, size: 19 })] })],
            }),
            new TableCell({
              width: { size: TEXT_WIDTH - labelWidth, type: WidthType.DXA },
              margins: { top: 60, bottom: 60, left: 120, right: 120 },
              children: [new Paragraph({ spacing: { after: 0 }, children: [run(r.value, { size: 19 })] })],
            }),
          ],
        }),
    ),
  });
}

function blockToDocx(b: DocBlock): Array<Paragraph | Table> {
  switch (b.kind) {
    case "heading":
      return [new Paragraph({ heading: b.level === 2 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2, keepNext: true, children: [run(b.text)] })];
    case "paragraph":
      return [new Paragraph({ children: inlineRuns(b.inlines) })];
    case "notice":
      return [noticeParagraph(b.label, b.text, b.tone)];
    case "status":
      return [
        new Paragraph({
          spacing: { after: 120 },
          children: [run("검토 상태  ", { bold: true, size: 18, color: COLOR.muted }), run(b.text, { size: 18, bold: true, color: b.reviewed ? COLOR.success : COLOR.warning })],
        }),
      ];
    case "meta":
      return [metaTable(b.rows), new Paragraph({ spacing: { after: 120 }, children: [] })];
    case "bullets":
      return b.items.map((it) => new Paragraph({ bullet: { level: 0 }, spacing: { after: 80 }, children: inlineRuns(it) }));
    case "numbered":
      return b.items.flatMap((it, i) => {
        const out = [
          new Paragraph({
            indent: { left: 400, hanging: 400 },
            spacing: { after: it.detail.length ? 20 : 100 },
            children: [run(`${i + 1}.  `, { bold: true, color: COLOR.accent }), ...inlineRuns(it.inlines)],
          }),
        ];
        if (it.detail.length) out.push(new Paragraph({ indent: { left: 400 }, spacing: { after: 120 }, children: inlineRuns(it.detail, { size: 18 }) }));
        return out;
      });
    case "quote": {
      const bar = { style: BorderStyle.SINGLE, size: 24, color: COLOR.accent, space: 8 } as const;
      const common = { indent: { left: 240, right: 120 }, border: { left: bar }, shading: { type: ShadingType.CLEAR, fill: COLOR.quoteFill, color: "auto" } } as const;
      const text = b.text.replace(/^["“”]+|["“”]+$/g, "");
      const out = [
        new Paragraph({ ...common, spacing: { before: 120, after: 0 }, children: [run(`“${text}”`, { italics: true, size: 22 })] }),
        new Paragraph({
          ...common,
          spacing: { after: b.context ? 0 : 160 },
          children: [run("— ", { size: 18, color: COLOR.subheading }), ...inlineRuns(b.attribution, { size: 18, color: COLOR.subheading })],
        }),
      ];
      if (b.context) out.push(new Paragraph({ ...common, spacing: { after: 160 }, children: [run(`맥락: ${b.context}`, { size: 18, color: COLOR.muted })] }));
      return out;
    }
    case "sources":
      return [
        new Paragraph({ spacing: { before: 80, after: 40 }, children: [run("근거", { bold: true, size: 18, color: COLOR.muted })] }),
        ...b.items.map(
          (s) =>
            new Paragraph({
              indent: { left: 360, hanging: 360 },
              spacing: { after: 40 },
              children: [run(`[${s.n}] `, { bold: true, size: 18, color: COLOR.accent }), run(s.label, { size: 18, color: COLOR.muted }), ...(s.text ? [run(` — “${s.text}”`, { size: 18, color: COLOR.muted })] : [])],
            }),
        ),
        new Paragraph({ spacing: { after: 120 }, children: [] }),
      ];
    case "transcript": {
      let prev: string | null | undefined;
      return b.lines.map((line) => {
        const changed = prev !== undefined && line.speaker !== prev;
        prev = line.speaker;
        const children: TextRun[] = [];
        if (line.time) children.push(run(`[${line.time}]  `, { color: COLOR.subtle, size: 18 }));
        if (line.speaker) children.push(run(`${line.speaker}: `, { bold: true, color: COLOR.heading }));
        children.push(run(line.text));
        return new Paragraph({ spacing: { before: changed ? 140 : 0, after: 60 }, children });
      });
    }
  }
}

export async function renderDocx(doc: ExportDocument, opts: { projectTitle: string }): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [run(doc.title)] }),
    new Paragraph({ spacing: { after: 240 }, children: [run(doc.subtitle, { color: COLOR.muted, size: 18 })] }),
    ...doc.blocks.flatMap(blockToDocx),
  ];
  const small = { size: 16, color: COLOR.subtle } as const;
  const document = new Document({
    creator: APP_NAME,
    lastModifiedBy: APP_NAME,
    title: doc.title,
    subject: doc.kindLabel,
    description: doc.subtitle,
    keywords: `${APP_NAME}, 인터뷰, ${doc.kindLabel}`,
    styles: {
      default: {
        document: {
          run: { font: DOCX_FONT, size: 21, color: COLOR.text, language: { value: "ko-KR", eastAsia: "ko-KR" } },
          paragraph: { spacing: { after: 120, line: 312 } },
        },
        title: { run: { font: DOCX_FONT, size: 36, bold: true, color: COLOR.title }, paragraph: { spacing: { after: 80 } } },
        heading1: { run: { font: DOCX_FONT, size: 28, bold: true, color: COLOR.heading }, paragraph: { spacing: { before: 360, after: 140 } } },
        heading2: { run: { font: DOCX_FONT, size: 24, bold: true, color: COLOR.subheading }, paragraph: { spacing: { before: 240, after: 100 } } },
      },
    },
    sections: [
      {
        properties: { page: { size: { width: PAGE.width, height: PAGE.height }, margin: { top: PAGE.margin, right: PAGE.margin, bottom: PAGE.margin, left: PAGE.margin } } },
        headers: {
          default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [run(`${opts.projectTitle} · ${doc.kindLabel}`, small)] })] }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  run(`${APP_NAME} · 생성 일시 ${doc.generatedLabel}`, small),
                  new TextRun({ ...small, children: ["  ·  ", PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES] }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(document);
}
