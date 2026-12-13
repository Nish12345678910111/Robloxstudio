import { useMemo, useState } from "react";
import { csvParse, resolveCsvDelimiter, rowsToCsv } from "./nish-devtools-expanded-utils.js";
import "./nish-devtools-replacement.css";


export default function CsvTableEditor({ input, onInputChange, options }) {
  const [sort, setSort] = useState(null);
  const parsed = useMemo(() => { try { const delimiter = resolveCsvDelimiter(input || "", options.delimiter || "Auto detect"); return { rows: csvParse(input || "", delimiter), error: "" }; } catch (error) { return { rows: [], error: error.message }; } }, [input, options.delimiter]);
  const rawRows = parsed.rows;
  const headerRow = options.headerRow !== false;
  const width = Math.max(1, ...rawRows.map(row => row.length), 1);
  const headers = headerRow ? Array.from({ length: width }, (_, index) => rawRows[0]?.[index] || `Column ${index + 1}`) : Array.from({ length: width }, (_, index) => `Column ${index + 1}`);
  const body = headerRow ? rawRows.slice(1) : rawRows;
  const visible = body.map((row, index) => ({ row, index })).sort((a, b) => sort ? String(a.row[sort.index] || "").localeCompare(String(b.row[sort.index] || ""), undefined, { numeric: true }) * (sort.direction === "descending" ? -1 : 1) : a.index - b.index);
  const write = rows => onInputChange(rowsToCsv(rows, resolveCsvDelimiter(input, options.delimiter || "Auto detect")));
  const change = (rawIndex, column, value) => {
    const rows = rawRows.map(row => [...row]);
    while (rows.length <= rawIndex) rows.push([]);
    while (rows[rawIndex].length <= column) rows[rawIndex].push("");
    rows[rawIndex][column] = value;
    write(rows);
  };
  const addRow = () => { const rows = rawRows.map(row => [...row]); if (!rows.length && headerRow) rows.push([...headers]); rows.push(Array(width).fill("")); write(rows); };
  const addColumn = () => { const rows = rawRows.map(row => [...row, ""]); if (headerRow) { if (!rows.length) rows.push([...headers, `Column ${width + 1}`]); else rows[0][width] = `Column ${width + 1}`; } write(rows); };
  const toggleSort = index => setSort(current => current?.index === index ? { index, direction: current.direction === "ascending" ? "descending" : "ascending" } : { index, direction: "ascending" });
  return <div className="nr-csv-editor">
    {parsed.error && <p className="nr-inline-error">{parsed.error}</p>}
    {!parsed.error && <div className="nr-table-wrap"><table><thead><tr>{headers.map((header, col) => <th key={col}><button type="button" onClick={() => toggleSort(col)} title="Sort the preview by this column">{header || `Column ${col + 1}`}{sort?.index === col ? sort.direction === "ascending" ? " ↑" : " ↓" : " ↕"}</button>{headerRow && <input aria-label={`Edit header ${header || col + 1}`} value={rawRows[0]?.[col] || ""} onChange={event => change(0, col, event.target.value)} />}</th>)}</tr></thead><tbody>{visible.slice(0, 100).map(({ row, index }) => {
      const originalIndex = headerRow ? index + 1 : index;
      return <tr key={originalIndex}>{headers.map((_, col) => <td key={col}><input aria-label={`${headers[col]} row ${originalIndex + 1}`} value={row[col] ?? ""} onChange={event => change(Math.max(0, originalIndex), col, event.target.value)} /></td>)}</tr>;
    })}</tbody></table></div>}
    <div className="nr-inline-actions"><button className="nd-quiet-button" type="button" onClick={addRow}>Add row</button><button className="nd-quiet-button" type="button" onClick={addColumn}>Add column</button><span className="nr-muted">{body.length} data row{body.length === 1 ? "" : "s"} · edits are held in this editor</span></div>
  </div>;
}
