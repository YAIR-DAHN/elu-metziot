// כותב קובץ אקסל אמיתי (xlsx) בדפדפן, בלי ספריות: כמה גיליונות, כיוון מימין לשמאל,
// שורת כותרת מודגשת וקפואה, רוחב עמודות, מספרים כמספרים וטקסט כטקסט.
// xlsxLite([{ name, rows: [[...]], widths: [..] }]) מחזיר רשימת חלקים ל-Blob.
(function (root) {
    var SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    var REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
    var DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

    function esc(value) {
        return String(value)
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function columnName(index) {
        var name = '';
        for (var n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
            name = String.fromCharCode(65 + (n - 1) % 26) + name;
        }
        return name;
    }

    function sheetName(value, index, used) {
        var name = String(value || '').replace(/[\\\/\?\*\[\]:]/g, ' ').trim().slice(0, 31) || ('גיליון ' + (index + 1));
        while (used[name]) name = name.slice(0, 28) + ' ' + (index + 1);
        used[name] = true;
        return name;
    }

    function sheetXml(sheet, first) {
        var widths = sheet.widths || [];
        var cols = widths.length ? '<cols>' + widths.map(function (width, i) {
            return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + width + '" customWidth="1"/>';
        }).join('') + '</cols>' : '';
        var body = sheet.rows.map(function (row, r) {
            var cells = row.map(function (value, c) {
                var ref = ' r="' + columnName(c) + (r + 1) + '"' + (r === 0 ? ' s="1"' : '');
                if (value === null || value === undefined || value === '') return r === 0 ? '<c' + ref + '/>' : '';
                if (typeof value === 'number' && isFinite(value)) return '<c' + ref + '><v>' + value + '</v></c>';
                return '<c' + ref + ' t="inlineStr"><is><t xml:space="preserve">' + esc(value) + '</t></is></c>';
            }).join('');
            return '<row r="' + (r + 1) + '"' + (r === 0 ? ' ht="26" customHeight="1"' : '') + '>' + cells + '</row>';
        }).join('');
        return XML + '<worksheet xmlns="' + SHEET_NS + '">' +
            '<sheetViews><sheetView rightToLeft="1"' + (first ? ' tabSelected="1"' : '') + ' workbookViewId="0">' +
            '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
            '<sheetFormatPr defaultRowHeight="18"/>' + cols + '<sheetData>' + body + '</sheetData></worksheet>';
    }

    var STYLES = XML + '<styleSheet xmlns="' + SHEET_NS + '">' +
        '<fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF12294A"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

    var crcTable = null;

    function crc32(bytes) {
        if (!crcTable) {
            crcTable = [];
            for (var n = 0; n < 256; n++) {
                var c = n;
                for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
                crcTable[n] = c >>> 0;
            }
        }
        var crc = 0xFFFFFFFF;
        for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    // ארכיון ZIP בלי דחיסה. הקבצים קטנים, ואקסל קורא אותו כרגיל.
    function zip(files) {
        var encoder = new TextEncoder();
        var parts = [];
        var central = [];
        var offset = 0;
        files.forEach(function (file) {
            var name = encoder.encode(file.name);
            var data = encoder.encode(file.text);
            var crc = crc32(data);
            var local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true);
            local.setUint16(12, 0x21, true);
            local.setUint32(14, crc, true);
            local.setUint32(18, data.length, true);
            local.setUint32(22, data.length, true);
            local.setUint16(26, name.length, true);
            var entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014b50, true);
            entry.setUint16(4, 20, true);
            entry.setUint16(6, 20, true);
            entry.setUint16(14, 0x21, true);
            entry.setUint32(16, crc, true);
            entry.setUint32(20, data.length, true);
            entry.setUint32(24, data.length, true);
            entry.setUint16(28, name.length, true);
            entry.setUint32(42, offset, true);
            parts.push(new Uint8Array(local.buffer), name, data);
            central.push(new Uint8Array(entry.buffer), name);
            offset += 30 + name.length + data.length;
        });
        var centralSize = central.reduce(function (sum, part) { return sum + part.length; }, 0);
        var end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, centralSize, true);
        end.setUint32(16, offset, true);
        return parts.concat(central, [new Uint8Array(end.buffer)]);
    }

    function xlsxLite(sheets) {
        var used = {};
        var names = sheets.map(function (sheet, i) { return sheetName(sheet.name, i, used); });
        var files = [{
            name: '[Content_Types].xml',
            text: XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                '<Default Extension="xml" ContentType="application/xml"/>' +
                '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
                '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
                sheets.map(function (sheet, i) {
                    return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
                }).join('') + '</Types>'
        }, {
            name: '_rels/.rels',
            text: XML + '<Relationships xmlns="' + REL_NS + '"><Relationship Id="rId1" Type="' + DOC_REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'
        }, {
            name: 'xl/workbook.xml',
            text: XML + '<workbook xmlns="' + SHEET_NS + '" xmlns:r="' + DOC_REL + '"><bookViews><workbookView/></bookViews><sheets>' +
                names.map(function (name, i) {
                    return '<sheet name="' + esc(name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
                }).join('') + '</sheets></workbook>'
        }, {
            name: 'xl/_rels/workbook.xml.rels',
            text: XML + '<Relationships xmlns="' + REL_NS + '">' +
                sheets.map(function (sheet, i) {
                    return '<Relationship Id="rId' + (i + 1) + '" Type="' + DOC_REL + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
                }).join('') +
                '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + DOC_REL + '/styles" Target="styles.xml"/></Relationships>'
        }, {
            name: 'xl/styles.xml',
            text: STYLES
        }];
        sheets.forEach(function (sheet, i) {
            files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', text: sheetXml(sheet, i === 0) });
        });
        return zip(files);
    }

    root.xlsxLite = xlsxLite;
})(typeof window !== 'undefined' ? window : globalThis);
