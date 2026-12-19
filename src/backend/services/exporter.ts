import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import {
  HttpError,
  groupSkillsByCategory,
  renderResumeText,
  sanitizeFilename,
} from '../../shared/constants.js';
import type { ResumeSections, ResumeStyleConfig, UserProfile } from '../../shared/types.js';

export type ExportFormat = 'pdf' | 'docx' | 'txt';
export type ResumePdfStyle = 'classic-ats' | 'modern-accent' | 'executive-serif';

export function parseResumeStyle(raw?: string): ResumePdfStyle {
  if (!raw) return 'classic-ats';
  const norm = raw.trim().toLowerCase();
  if (norm === 'modern-accent' || norm === 'executive-serif' || norm === 'classic-ats') {
    return norm;
  }
  return 'classic-ats';
}

export const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain; charset=utf-8',
};

export function parseExportFormat(raw?: string): ExportFormat {
  if (raw === undefined || raw === '') {
    return 'pdf';
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'pdf' || normalized === 'docx' || normalized === 'txt') {
    return normalized;
  }
  throw new HttpError(
    400,
    `Unsupported export format: "${raw}". Supported formats: pdf, docx, txt`,
    'INVALID_EXPORT_FORMAT',
  );
}

export function buildExportFilename(
  nameOrTitle: string,
  jobId: string,
  version: number,
  format: ExportFormat,
): string {
  const safeName = sanitizeFilename(nameOrTitle || 'resume');
  const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'job';
  return `${safeName}-${safeJobId}-v${version}.${format}`;
}

export function generateTxtBuffer(sections: ResumeSections, title?: string): Buffer {
  const content = renderResumeText(sections, title);
  return Buffer.from(content, 'utf8');
}

function buildContactLine(profile?: Partial<UserProfile>): string {
  if (!profile) return '';
  const parts: string[] = [];
  if (profile.email?.trim()) parts.push(profile.email.trim());
  if (profile.phone?.trim()) parts.push(profile.phone.trim());
  if (profile.location) {
    const loc = [profile.location.city, profile.location.state, profile.location.country]
      .filter((p) => Boolean(p && p.trim()))
      .join(', ');
    if (loc) parts.push(loc);
  }
  if (profile.linkedinUrl?.trim()) parts.push(profile.linkedinUrl.trim());
  if (profile.githubUrl?.trim()) parts.push(profile.githubUrl.trim());
  return parts.join(' | ');
}

export async function generatePdfBuffer(
  sections: ResumeSections,
  title?: string,
  profile?: Partial<UserProfile>,
  style: ResumePdfStyle = 'classic-ats',
  embeddedLinks = true,
  styleConfig?: Partial<ResumeStyleConfig>,
  diffBaseSections?: ResumeSections,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const cfg: ResumeStyleConfig = {
      template: styleConfig?.template ?? 'centered',
      presetStyle: styleConfig?.presetStyle ?? style,
      embeddedLinks: styleConfig?.embeddedLinks ?? embeddedLinks,
      accentColor:
        styleConfig?.accentColor ||
        (style === 'modern-accent' ? '#0f4c5c' : style === 'executive-serif' ? '#1e293b' : '#000000'),
      fontFamily:
        styleConfig?.fontFamily ?? (style === 'executive-serif' ? 'Times-Roman' : 'Helvetica'),
      nameSize: styleConfig?.nameSize ?? 17.5,
      sectionHeaderSize: styleConfig?.sectionHeaderSize ?? 9.2,
      subHeaderSize: styleConfig?.subHeaderSize ?? 8.9,
      bodyTextSize: styleConfig?.bodyTextSize ?? 8.2,
      dateFormat: styleConfig?.dateFormat ?? 'MMM YYYY',
      bulletIcon: styleConfig?.bulletIcon ?? '•',
      hideDivider: styleConfig?.hideDivider ?? false,
      headerAlignment:
        styleConfig?.headerAlignment ??
        (styleConfig?.template === 'standard' || styleConfig?.template === 'structured' ? 'left' : 'center'),
      educationOrder: styleConfig?.educationOrder ?? 'institution-first',
      skillsLayout: styleConfig?.skillsLayout ?? 'grouped',
      sectionSpacing: styleConfig?.sectionSpacing ?? (styleConfig?.template === 'compact' ? 1.5 : 2.5),
      entrySpacing: styleConfig?.entrySpacing ?? (styleConfig?.template === 'compact' ? 1.5 : 2),
      lineSpacing: styleConfig?.lineSpacing ?? 0.45,
      topBottomMargin: styleConfig?.topBottomMargin ?? (styleConfig?.template === 'compact' ? 18 : 22),
      sideMargin: styleConfig?.sideMargin ?? (styleConfig?.template === 'compact' ? 20 : 22),
      alignJustify: styleConfig?.alignJustify ?? false,
    };

    const marginY = Math.max(12, Math.min(72, cfg.topBottomMargin));
    const marginX = Math.max(12, Math.min(72, cfg.sideMargin));
    const doc = new PDFDocument({
      margins: { top: marginY, bottom: marginY, left: marginX, right: marginX },
      size: 'LETTER',
      compress: false,
      info: {
        Title: title || profile?.fullName || 'Tailored Resume',
        Author: profile?.fullName || 'JobsLeft Applicant',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer | Uint8Array) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', (err: Error) => {
      reject(err);
    });

    const fontRegular = cfg.fontFamily;
    const fontBold =
      cfg.fontFamily === 'Times-Roman'
        ? 'Times-Bold'
        : cfg.fontFamily === 'Courier'
          ? 'Courier-Bold'
          : 'Helvetica-Bold';
    const fontItalic =
      cfg.fontFamily === 'Times-Roman'
        ? 'Times-Italic'
        : cfg.fontFamily === 'Courier'
          ? 'Courier-Oblique'
          : 'Helvetica-Oblique';
    const accentColor = /^#[0-9a-fA-F]{6}$/.test(cfg.accentColor) ? cfg.accentColor : '#000000';
    const ruleColor = accentColor === '#000000' ? '#222222' : accentColor;
    const contentWidth = doc.page.width - marginX * 2;
    const pageBottomLimit = doc.page.height - marginY;
    const bulletPrefix = `${cfg.bulletIcon} `;
    const textAlign = cfg.alignJustify ? ('justify' as const) : ('left' as const);

    const cleanBullet = (raw: string): string =>
      raw
        .trim()
        .replace(/^(?:[-•▪▸–]+|\*(?!\*))\s*/, '')
        .trim();

    const normDiff = (raw: string): string =>
      cleanBullet(raw)
        .replace(/\*\*/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const prevSkillsSet = diffBaseSections
      ? new Set((diffBaseSections.skills ?? []).map((s) => s.trim().toLowerCase()))
      : null;
    const prevCertsSet = diffBaseSections
      ? new Set((diffBaseSections.certifications ?? []).map(normDiff))
      : null;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > pageBottomLimit) {
        doc.addPage();
      }
    };

    const renderRichLine = (
      text: string,
      opts: {
        x?: number;
        width?: number;
        fontSize?: number;
        prefix?: string;
        highlight?: boolean;
        highlightColor?: string;
      } = {},
    ) => {
      const fontSize = opts.fontSize ?? cfg.bodyTextSize;
      const x = opts.x ?? marginX;
      const width = opts.width ?? contentWidth;
      const parts = text.split(/(\[\[HL\]\].*?\[\[\/HL\]\]|\*\*[^*]+\*\*)/g).filter(Boolean);
      const startText = opts.prefix ?? '';
      if (parts.length === 0) return;

      if (opts.highlight) {
        const plainForMeasure = `${startText}${text
          .replace(/\[\[\/?HL\]\]/g, '')
          .replace(/\*\*/g, '')}`;
        doc.font(fontRegular).fontSize(fontSize);
        const h = doc.heightOfString(plainForMeasure, {
          width,
          lineGap: cfg.lineSpacing,
          align: textAlign,
        });
        ensureSpace(h + 2);
        doc
          .save()
          .roundedRect(x - 2, doc.y - 0.5, width + 4, h + 1, 2)
          .fill(opts.highlightColor ?? '#fef08a')
          .restore();
      }

      doc.font(fontRegular).fontSize(fontSize).fillColor('#111111');
      doc.x = x;

      parts.forEach((part, idx) => {
        const isHlPart = part.startsWith('[[HL]]') && part.endsWith('[[/HL]]');
        const isBoldPart = !isHlPart && part.startsWith('**') && part.endsWith('**') && part.length > 4;
        const clean = isHlPart
          ? part.slice(6, -7)
          : isBoldPart
            ? part.slice(2, -2)
            : part;
        const isFirst = idx === 0;
        const isLast = idx === parts.length - 1;
        doc
          .font(isHlPart || isBoldPart ? fontBold : fontRegular)
          .fontSize(fontSize)
          .fillColor(isHlPart ? '#047857' : '#111111');
        if (isFirst) {
          doc.text(`${startText}${clean}`, x, doc.y, {
            width,
            lineGap: cfg.lineSpacing,
            align: textAlign,
            underline: isHlPart,
            continued: !isLast,
          });
        } else {
          doc.text(clean, {
            width,
            lineGap: cfg.lineSpacing,
            align: textAlign,
            underline: isHlPart,
            continued: !isLast,
          });
        }
      });
      doc.fillColor('#111111');
    };

    const drawSectionHeading = (heading: string) => {
      ensureSpace(22);
      doc.y += cfg.sectionSpacing;
      doc
        .font(fontBold)
        .fontSize(cfg.sectionHeaderSize)
        .fillColor(accentColor)
        .text(heading.toUpperCase(), marginX, doc.y, { width: contentWidth });
      if (!cfg.hideDivider) {
        const ruleY = doc.y + 0.5;
        doc
          .save()
          .moveTo(marginX, ruleY)
          .lineTo(marginX + contentWidth, ruleY)
          .lineWidth(cfg.presetStyle === 'modern-accent' ? 1.0 : 0.65)
          .strokeColor(ruleColor)
          .stroke()
          .restore();
        doc.y = ruleY + 2.5;
      } else {
        doc.y += 2;
      }
      doc.fillColor('#111111');
    };

    const drawLeftRightRow = (
      leftBold: string,
      leftItalic: string,
      rightBold: string,
      fontSize = cfg.subHeaderSize,
    ) => {
      ensureSpace(16);
      const rowY = doc.y;
      const rightWidth = 130;
      const leftWidth = contentWidth - rightWidth - 6;

      doc.font(fontBold).fontSize(fontSize).fillColor('#111111');
      if (leftItalic) {
        doc.text(`${leftBold}  |  `, marginX, rowY, { width: leftWidth, continued: true });
        doc.font(fontItalic).text(leftItalic, { width: leftWidth, continued: false });
      } else {
        doc.text(leftBold, marginX, rowY, { width: leftWidth });
      }
      const nextY = doc.y;

      if (rightBold) {
        doc
          .font(fontBold)
          .fontSize(fontSize)
          .fillColor('#111111')
          .text(rightBold, marginX + contentWidth - rightWidth, rowY, {
            width: rightWidth,
            align: 'right',
            lineBreak: false,
          });
      }
      doc.y = nextY;
    };

    const stripVietnameseDiacritics = (input: string): string =>
      input
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D');

    const resolveAsciiResumeName = (): string => {
      const first = profile?.preferredFirstName?.trim() || profile?.firstName?.trim() || '';
      const middle = profile?.preferredMiddleName?.trim() || profile?.middleName?.trim() || '';
      const last = profile?.preferredLastName?.trim() || profile?.lastName?.trim() || '';
      const combined = [first, middle, last].filter(Boolean).join(' ').trim();
      const raw = combined || profile?.fullName?.trim() || title?.trim() || 'Resume';
      return stripVietnameseDiacritics(raw);
    };

    const headerName = resolveAsciiResumeName();

    doc
      .font(fontBold)
      .fontSize(cfg.nameSize)
      .fillColor(accentColor)
      .text(headerName, marginX, marginY, { width: contentWidth, align: cfg.headerAlignment });

    const contactItems: Array<{ label: string; href?: string }> = [];
    if (profile?.phone?.trim()) contactItems.push({ label: profile.phone.trim() });
    if (profile?.email?.trim()) {
      contactItems.push({
        label: profile.email.trim(),
        href: cfg.embeddedLinks ? `mailto:${profile.email.trim()}` : undefined,
      });
    }
    if (profile?.linkedinUrl?.trim()) {
      contactItems.push({
        label: cfg.embeddedLinks ? 'LinkedIn' : profile.linkedinUrl.trim(),
        href: cfg.embeddedLinks ? profile.linkedinUrl.trim() : undefined,
      });
    }
    if (profile?.githubUrl?.trim()) {
      contactItems.push({
        label: cfg.embeddedLinks ? 'GitHub' : profile.githubUrl.trim(),
        href: cfg.embeddedLinks ? profile.githubUrl.trim() : undefined,
      });
    }
    if (profile?.portfolioUrl?.trim()) {
      contactItems.push({
        label: cfg.embeddedLinks ? 'Portfolio' : profile.portfolioUrl.trim(),
        href: cfg.embeddedLinks ? profile.portfolioUrl.trim() : undefined,
      });
    }

    if (contactItems.length > 0) {
      const contactFontSize = Math.max(7.5, cfg.bodyTextSize);
      doc.font(fontRegular).fontSize(contactFontSize);
      const separator = '  |  ';
      const totalLineText = contactItems.map((i) => i.label).join(separator);
      const measuredW = doc.widthOfString(totalLineText);
      const contactY = doc.y + 1;

      if (measuredW <= contentWidth) {
        const startX =
          cfg.headerAlignment === 'left'
            ? marginX
            : cfg.headerAlignment === 'right'
              ? marginX + Math.max(0, contentWidth - measuredW)
              : marginX + Math.max(0, (contentWidth - measuredW) / 2);
        let curX = startX;
        contactItems.forEach((item, idx) => {
          const itemW = doc.widthOfString(item.label);
          doc
            .font(fontRegular)
            .fontSize(contactFontSize)
            .fillColor(item.href ? '#0f4c81' : '#333333')
            .text(item.label, curX, contactY, {
              width: itemW + 2,
              lineBreak: false,
              underline: Boolean(item.href),
            });
          if (item.href) {
            doc.link(curX, contactY, itemW, 11, item.href);
          }
          curX += itemW;
          if (idx < contactItems.length - 1) {
            const sepW = doc.widthOfString(separator);
            doc
              .fillColor('#666666')
              .text(separator, curX, contactY, { width: sepW + 2, lineBreak: false });
            curX += sepW;
          }
        });
        doc.y = contactY + 12;
      } else {
        doc
          .fillColor('#333333')
          .text(totalLineText, marginX, contactY, { width: contentWidth, align: cfg.headerAlignment });
      }
    }
    doc.fillColor('#111111');

    // 1. Summary
    if (sections.summary?.trim()) {
      drawSectionHeading('Summary');
      const summaryChanged =
        Boolean(diffBaseSections) &&
        normDiff(sections.summary) !== normDiff(diffBaseSections?.summary ?? '');
      renderRichLine(sections.summary.trim(), {
        fontSize: cfg.bodyTextSize + 0.2,
        highlight: summaryChanged,
      });
    }

    // 2. Education
    if (sections.education && sections.education.length > 0) {
      drawSectionHeading('Education');
      for (const edu of sections.education) {
        const degLine = [edu.degree, edu.field].filter(Boolean).join(', ');
        if (cfg.educationOrder === 'degree-first') {
          drawLeftRightRow(degLine || edu.institution || '', '', edu.graduationDate || '');
          if (edu.institution || edu.gpa) {
            doc
              .font(fontItalic)
              .fontSize(cfg.bodyTextSize)
              .fillColor('#333333')
              .text([edu.institution, edu.gpa ? `GPA: ${edu.gpa}` : ''].filter(Boolean).join(' · '), marginX);
            doc.fillColor('#111111');
          }
        } else {
          drawLeftRightRow(edu.institution || '', '', edu.graduationDate || '');
          if (degLine || edu.gpa) {
            doc
              .font(fontItalic)
              .fontSize(cfg.bodyTextSize)
              .fillColor('#333333')
              .text([degLine, edu.gpa ? `GPA: ${edu.gpa}` : ''].filter(Boolean).join(' · '), marginX);
            doc.fillColor('#111111');
          }
        }
        doc.y += cfg.entrySpacing;
      }
    }

    // 3. Experience
    if (sections.experience && sections.experience.length > 0) {
      drawSectionHeading('Experience');
      for (const exp of sections.experience) {
        const dates = [exp.startDate, exp.endDate].filter(Boolean).join(' - ');
        drawLeftRightRow(exp.company || '', exp.role || '', dates);
        if (exp.url?.trim()) {
          const href = exp.url.trim();
          const linkText = cfg.embeddedLinks
            ? exp.urlLabel?.trim() || 'Website link'
            : href;
          const linkY = doc.y;
          doc.font(fontRegular).fontSize(Math.max(7.5, cfg.bodyTextSize - 0.2));
          const linkW = Math.min(doc.widthOfString(linkText), contentWidth);
          doc
            .fillColor('#0f4c81')
            .text(linkText, marginX, linkY, {
              width: linkW + 2,
              lineBreak: false,
              underline: true,
            });
          doc.link(marginX, linkY, linkW, 10, href);
          doc.y = linkY + 10.5;
          doc.fillColor('#111111');
        }
        const prevExp = diffBaseSections
          ? (diffBaseSections.experience ?? []).find(
              (pe) =>
                (exp.id && pe.id === exp.id) ||
                (normDiff(pe.company) === normDiff(exp.company) &&
                  normDiff(pe.role) === normDiff(exp.role)),
            )
          : null;
        const prevExpBullets = prevExp
          ? new Set((prevExp.bullets ?? []).map(normDiff))
          : null;

        for (const rawBullet of exp.bullets ?? []) {
          const b = cleanBullet(rawBullet);
          if (b) {
            const bulletChanged =
              Boolean(diffBaseSections) && (!prevExpBullets || !prevExpBullets.has(normDiff(b)));
            renderRichLine(b, {
              x: marginX + 7,
              width: contentWidth - 7,
              fontSize: cfg.bodyTextSize,
              prefix: bulletPrefix,
              highlight: bulletChanged,
            });
          }
        }
        doc.y += cfg.entrySpacing;
      }
    }

    // 4. Projects
    if (sections.projects && sections.projects.length > 0) {
      drawSectionHeading('Projects');
      for (const proj of sections.projects) {
        ensureSpace(16);
        const projRowY = doc.y;
        const projHref = proj.url?.trim();
        const projLinkLabel = projHref
          ? cfg.embeddedLinks
            ? proj.urlLabel?.trim() || 'GitHub'
            : projHref
          : '';
        const projDates = [proj.startDate, proj.endDate].filter(Boolean).join(' - ');
        const projOrg = proj.organization?.trim() || '';
        const rightWidth = projDates ? 120 : 0;
        const leftMaxWidth = contentWidth - rightWidth - (projDates ? 8 : 0);

        // Draw left header inline: "ASC Social Platform  |  GitHub  |  University of Alberta"
        let curX = marginX;
        const headerFontSize = cfg.subHeaderSize;
        const sep = '  |  ';

        const nameText = proj.name?.trim() || '';
        if (nameText) {
          doc.font(fontBold).fontSize(headerFontSize).fillColor('#111111');
          const nameW = Math.min(doc.widthOfString(nameText), leftMaxWidth);
          doc.text(nameText, curX, projRowY, { width: nameW + 2, lineBreak: false });
          curX += nameW;
        }

        if (projHref && projLinkLabel) {
          doc.font(fontRegular).fontSize(headerFontSize).fillColor('#666666');
          const sepW = doc.widthOfString(sep);
          doc.text(sep, curX, projRowY, { width: sepW + 2, lineBreak: false });
          curX += sepW;

          doc.font(fontRegular).fontSize(headerFontSize).fillColor('#0f4c81');
          const linkW = Math.min(doc.widthOfString(projLinkLabel), Math.max(40, marginX + leftMaxWidth - curX));
          doc.text(projLinkLabel, curX, projRowY, {
            width: linkW + 2,
            lineBreak: false,
            underline: true,
          });
          doc.link(curX, projRowY, linkW, 11, projHref);
          curX += linkW;
          doc.fillColor('#111111');
        }

        if (projOrg) {
          doc.font(fontRegular).fontSize(headerFontSize).fillColor('#666666');
          const sepW = doc.widthOfString(sep);
          doc.text(sep, curX, projRowY, { width: sepW + 2, lineBreak: false });
          curX += sepW;

          doc.font(fontItalic).fontSize(headerFontSize).fillColor('#111111');
          const orgW = Math.min(doc.widthOfString(projOrg), Math.max(40, marginX + leftMaxWidth - curX));
          doc.text(projOrg, curX, projRowY, { width: orgW + 2, lineBreak: false });
          curX += orgW;
        }

        if (projDates) {
          doc
            .font(fontBold)
            .fontSize(headerFontSize)
            .fillColor('#111111')
            .text(projDates, marginX + contentWidth - rightWidth, projRowY, {
              width: rightWidth,
              align: 'right',
              lineBreak: false,
            });
        }

        doc.y = projRowY + headerFontSize + 3;
        doc.fillColor('#111111');
        if (proj.description?.trim()) {
          const prevProj = diffBaseSections
            ? (diffBaseSections.projects ?? []).find(
                (pp) => (proj.id && pp.id === proj.id) || normDiff(pp.name) === normDiff(proj.name),
              )
            : null;
          const prevProjLines = prevProj
            ? new Set((prevProj.description ?? '').split(/\r?\n/).map(normDiff).filter(Boolean))
            : null;
          const lines = proj.description.split(/\r?\n/).map(cleanBullet).filter(Boolean);
          for (const line of lines) {
            const lineChanged =
              Boolean(diffBaseSections) && (!prevProjLines || !prevProjLines.has(normDiff(line)));
            renderRichLine(line, {
              x: marginX + 7,
              width: contentWidth - 7,
              fontSize: cfg.bodyTextSize,
              prefix: bulletPrefix,
              highlight: lineChanged,
            });
          }
        }
        doc.y += Math.max(1, cfg.entrySpacing - 0.5);
      }
    }

    // 5. Technical Skills
    if (sections.skills && sections.skills.length > 0) {
      drawSectionHeading('Technical Skills');
      const cleaned = sections.skills.map((s) => s.trim()).filter(Boolean);
      if (cfg.skillsLayout === 'grouped' && cleaned.length >= 10) {
        const grouped = groupSkillsByCategory(cleaned);
        const formatSkillToken = (skill: string): { text: string; isNew: boolean } => {
          const isNew = Boolean(prevSkillsSet) && !prevSkillsSet!.has(skill.trim().toLowerCase());
          return { text: isNew ? `[[HL]]${skill}[[/HL]]` : skill, isNew };
        };
        for (const group of grouped) {
          const formatted = group.items.map(formatSkillToken);
          const hasNew = formatted.some((f) => f.isNew);
          renderRichLine(`**${group.label}:** ${formatted.map((f) => f.text).join(', ')}`, {
            fontSize: cfg.bodyTextSize,
            highlight: hasNew,
            highlightColor: '#fef9c3',
          });
        }
      } else if (cfg.skillsLayout === 'two-column') {
        const half = Math.ceil(cleaned.length / 2);
        const colW = (contentWidth - 14) / 2;
        const startY = doc.y;
        const leftText = cleaned.slice(0, half).join(', ');
        const rightText = cleaned.slice(half).join(', ');
        doc.font(fontRegular).fontSize(cfg.bodyTextSize).fillColor('#111111');
        doc.text(leftText, marginX, startY, { width: colW, lineGap: cfg.lineSpacing });
        const leftEnd = doc.y;
        doc.text(rightText, marginX + colW + 14, startY, { width: colW, lineGap: cfg.lineSpacing });
        doc.y = Math.max(leftEnd, doc.y);
      } else {
        const formatted = cleaned.map((skill) => {
          const isNew = Boolean(prevSkillsSet) && !prevSkillsSet!.has(skill.trim().toLowerCase());
          return { text: isNew ? `[[HL]]${skill}[[/HL]]` : skill, isNew };
        });
        renderRichLine(formatted.map((f) => f.text).join(', '), {
          fontSize: cfg.bodyTextSize,
          highlight: formatted.some((f) => f.isNew),
          highlightColor: '#fef9c3',
        });
      }
    }

    // 6. Publications & Certifications (smart layout: full-width rich bullets when descriptions exist, 3-col grid when short)
    if (sections.certifications && sections.certifications.length > 0) {
      const certs = sections.certifications.map(cleanBullet).filter(Boolean);
      if (certs.length > 0) {
        drawSectionHeading('Publications & Certifications');
        const hasDescriptions = certs.some((c) => c.includes(':') || c.length > 48);

        if (hasDescriptions) {
          for (const cert of certs) {
            const isNewCert = Boolean(prevCertsSet) && !prevCertsSet!.has(normDiff(cert));
            const colonIdx = cert.indexOf(':');
            const richText =
              colonIdx > 0 && colonIdx < 65 && !cert.includes('**')
                ? `**${cert.slice(0, colonIdx + 1)}**${cert.slice(colonIdx + 1)}`
                : cert;
            renderRichLine(richText, {
              x: marginX + 7,
              width: contentWidth - 7,
              fontSize: cfg.bodyTextSize,
              prefix: bulletPrefix,
              highlight: isNewCert,
            });
          }
        } else {
          const cols = 3;
          const colGap = 10;
          const colWidth = (contentWidth - colGap * (cols - 1)) / cols;
          doc.font(fontRegular).fontSize(cfg.bodyTextSize).fillColor('#111111');

          for (let i = 0; i < certs.length; i += cols) {
            const rowCerts = certs.slice(i, i + cols);
            let rowHeight = 0;
            for (const cert of rowCerts) {
              const h = doc.heightOfString(`${bulletPrefix}${cert}`, { width: colWidth });
              if (h > rowHeight) rowHeight = h;
            }
            ensureSpace(rowHeight + 4);
            const rowY = doc.y;
            rowCerts.forEach((cert, colIdx) => {
              const colX = marginX + colIdx * (colWidth + colGap);
              const isNewCert = Boolean(prevCertsSet) && !prevCertsSet!.has(normDiff(cert));
              if (isNewCert) {
                doc
                  .save()
                  .roundedRect(colX - 2, rowY - 0.5, colWidth + 2, rowHeight + 1, 2)
                  .fill('#fef08a')
                  .restore();
              }
              doc.fillColor('#111111').text(`${bulletPrefix}${cert}`, colX, rowY, { width: colWidth, lineGap: 0.6 });
            });
            doc.y = rowY + rowHeight + 2;
          }
        }
      }
    }

    doc.end();
  });
}

export function countPdfPages(pdfBuffer: Buffer): number {
  const matches = pdfBuffer.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 1;
}

export async function findOptimalOnePageStyleConfig(
  sections: ResumeSections,
  title: string | undefined,
  profile: Partial<UserProfile> | undefined,
  baseConfig: ResumeStyleConfig,
): Promise<{ styleConfig: ResumeStyleConfig; pages: number }> {
  // Continuous relaxation scale t in [0..1]: 0 = tightest compact, 1 = relaxed & airy
  const lerp = (min: number, max: number, t: number, decimals = 2): number =>
    Number((min + (max - min) * t).toFixed(decimals));

  const buildCandidate = (t: number): ResumeStyleConfig => ({
    ...baseConfig,
    template: t < 0.35 ? 'compact' : baseConfig.template === 'compact' ? 'centered' : baseConfig.template,
    bodyTextSize: lerp(7.4, 8.7, t, 1),
    subHeaderSize: lerp(8.1, 9.5, t, 1),
    sectionHeaderSize: lerp(8.4, 9.8, t, 1),
    sectionSpacing: lerp(1.0, 5.0, t, 1),
    entrySpacing: lerp(0.8, 3.8, t, 1),
    lineSpacing: lerp(0.15, 1.15, t, 2),
    topBottomMargin: Math.round(lerp(14, 30, t, 0)),
    sideMargin: Math.round(lerp(16, 30, t, 0)),
  });

  const testT = async (t: number): Promise<{ cfg: ResumeStyleConfig; pages: number }> => {
    const cfg = buildCandidate(t);
    const buf = await generatePdfBuffer(
      sections,
      title,
      profile,
      cfg.presetStyle,
      cfg.embeddedLinks,
      cfg,
    );
    return { cfg, pages: countPdfPages(buf) };
  };

  // First check tightest possible; if even t=0 exceeds 1 page, return t=0
  const minRes = await testT(0);
  if (minRes.pages > 1) {
    return { styleConfig: minRes.cfg, pages: minRes.pages };
  }

  // Binary search for the HIGHEST (most relaxed/spacious) t that still fits cleanly in 1 page
  let lo = 0;
  let hi = 1;
  let best = minRes;

  for (let step = 0; step < 7; step += 1) {
    const mid = (lo + hi) / 2;
    const res = await testT(mid);
    if (res.pages <= 1) {
      best = res;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return { styleConfig: best.cfg, pages: best.pages };
}

export async function generateDocxBuffer(
  sections: ResumeSections,
  title?: string,
  profile?: Partial<UserProfile>,
): Promise<Buffer> {
  const children: Paragraph[] = [];

  const headerTitle = profile?.fullName?.trim() || title?.trim() || 'Resume';
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: headerTitle, bold: true, size: 32 })],
    }),
  );

  if (title?.trim() && profile?.fullName?.trim() && title.trim() !== profile.fullName.trim()) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: title.trim(), size: 22 })],
      }),
    );
  }

  const contactLine = buildContactLine(profile);
  if (contactLine) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: contactLine, size: 19, color: '444444' })],
        spacing: { after: 180 },
      }),
    );
  }

  const pushHeading = (label: string) => {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun({ text: label.toUpperCase(), bold: true, size: 24 })],
        spacing: { before: 180, after: 80 },
      }),
    );
  };

  if (sections.summary?.trim()) {
    pushHeading('Summary');
    children.push(
      new Paragraph({
        children: [new TextRun({ text: sections.summary.trim(), size: 21 })],
        spacing: { after: 120 },
      }),
    );
  }

  if (sections.skills && sections.skills.length > 0) {
    pushHeading('Skills');
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: sections.skills.map((s) => s.trim()).filter(Boolean).join(', '),
            size: 21,
          }),
        ],
        spacing: { after: 120 },
      }),
    );
  }

  if (sections.experience && sections.experience.length > 0) {
    pushHeading('Experience');
    for (const exp of sections.experience) {
      const roleLine = [exp.role, exp.company].filter(Boolean).join(' — ');
      const dates = [exp.startDate, exp.endDate].filter(Boolean).join(' - ');
      const loc = exp.location ? ` | ${exp.location}` : '';
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `${roleLine}${dates ? ` (${dates})` : ''}${loc}`,
              bold: true,
              size: 22,
            }),
          ],
          spacing: { before: 100, after: 40 },
        }),
      );
      for (const bullet of exp.bullets ?? []) {
        if (bullet.trim()) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              children: [new TextRun({ text: bullet.trim(), size: 21 })],
            }),
          );
        }
      }
    }
  }

  if (sections.projects && sections.projects.length > 0) {
    pushHeading('Projects');
    for (const proj of sections.projects) {
      const tech = proj.technologies?.length ? ` [${proj.technologies.join(', ')}]` : '';
      const url = proj.url ? ` (${proj.url})` : '';
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${proj.name}${tech}${url}`, bold: true, size: 22 })],
          spacing: { before: 100, after: 40 },
        }),
      );
      if (proj.description?.trim()) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: proj.description.trim(), size: 21 })],
            spacing: { after: 80 },
          }),
        );
      }
    }
  }

  if (sections.education && sections.education.length > 0) {
    pushHeading('Education');
    for (const edu of sections.education) {
      const deg = [edu.degree, edu.field].filter(Boolean).join(' in ');
      const gpa = edu.gpa ? `, GPA: ${edu.gpa}` : '';
      const grad = edu.graduationDate ? ` (${edu.graduationDate}${gpa})` : gpa ? ` (${gpa})` : '';
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${edu.institution} — ${deg}${grad}`, size: 21 })],
          spacing: { after: 60 },
        }),
      );
    }
  }

  if (sections.certifications && sections.certifications.length > 0) {
    pushHeading('Certifications');
    for (const cert of sections.certifications) {
      if (cert.trim()) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            children: [new TextRun({ text: cert.trim(), size: 21 })],
          }),
        );
      }
    }
  }

  const doc = new Document({
    sections: [
      {
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

export interface ExportTailoredResumeOptions {
  sections: ResumeSections;
  title?: string;
  profile?: Partial<UserProfile>;
  jobId: string;
  version: number;
  format: ExportFormat;
  style?: ResumePdfStyle;
  embeddedLinks?: boolean;
  styleConfig?: Partial<ResumeStyleConfig>;
  diffBaseSections?: ResumeSections;
  rawTextOverride?: string;
}

export interface ExportedResumeArtifact {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  format: ExportFormat;
}

export async function exportTailoredResume(
  options: ExportTailoredResumeOptions,
): Promise<ExportedResumeArtifact> {
  const {
    sections,
    title,
    profile,
    jobId,
    version,
    format,
    style,
    embeddedLinks,
    styleConfig,
    diffBaseSections,
    rawTextOverride,
  } = options;
  const asciiBase = (
    [profile?.preferredFirstName || profile?.firstName, profile?.middleName, profile?.preferredLastName || profile?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    profile?.fullName?.trim() ||
    title?.trim() ||
    'resume'
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
  const filename = buildExportFilename(asciiBase, jobId, version, format);
  const mimeType = EXPORT_MIME_TYPES[format];

  let buffer: Buffer;
  switch (format) {
    case 'pdf':
      buffer = await generatePdfBuffer(
        sections,
        title,
        profile,
        style ?? 'classic-ats',
        embeddedLinks ?? true,
        styleConfig,
        diffBaseSections,
      );
      break;
    case 'docx':
      buffer = await generateDocxBuffer(sections, title, profile);
      break;
    case 'txt':
      buffer = rawTextOverride
        ? Buffer.from(rawTextOverride, 'utf8')
        : generateTxtBuffer(sections, title);
      break;
  }

  return {
    buffer,
    filename,
    mimeType,
    format,
  };
}
