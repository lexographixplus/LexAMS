import { AlertCircle, BarChart3, Database, Table2 } from 'lucide-react';
import { metricsFor, number, sourceView, tableFor, titleCase } from '../../lib/reportSourceData.js';

function SourceMetrics({ source }) {
  return <div className="activity-report-source-metrics">{metricsFor(source).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value ?? '—'}</strong></div>)}</div>;
}

function SourceBars({ source }) {
  const rows = (source.breakdown || []).filter(item => Number.isFinite(Number(item.value)));
  const max = Math.max(1, ...rows.map(item => Number(item.value)));
  if (!rows.length) return <SourceMetrics source={source}/>;
  return <div className="activity-report-source-bars" aria-label={`${source.label} chart`}><div className="activity-report-source-heading"><BarChart3 size={15}/><strong>{source.label}</strong></div>{rows.map(item => {
    const width = Math.max(2, (Number(item.value) / max) * 100);
    return <div className="activity-report-source-bar" key={item.label}><div><span>{titleCase(item.label)}</span><strong>{number(item.value)}</strong></div><div role="img" aria-label={`${titleCase(item.label)}: ${number(item.value)}`}><span style={{ width: `${width}%` }}/></div></div>;
  })}</div>;
}

function SourceTable({ source }) {
  const table = tableFor(source);
  if (!table.rows.length) return <SourceMetrics source={source}/>;
  return <div className="activity-report-source-table-wrap"><div className="activity-report-source-heading"><Table2 size={15}/><strong>{source.label} records</strong></div><table><thead><tr>{table.columns.map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{table.rows.slice(0, 20).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table>{table.rows.length > 20 && <small>Showing 20 of {table.rows.length} records.</small>}</div>;
}

function JournalEvidence({ source }) {
  return <div className="activity-report-journal-evidence"><SourceMetrics source={source}/>{source.records?.slice(0, 5).map(record => <article key={record.id}><span>{record.date}{record.periodEnd ? `–${record.periodEnd}` : ''}</span><strong>{record.progress}</strong>{record.achievements && <p><b>Achievement:</b> {record.achievements}</p>}{record.challenges && <p><b>Challenge:</b> {record.challenges}</p>}{record.lessons && <p><b>Lesson:</b> {record.lessons}</p>}</article>)}</div>;
}

export default function ReportSourceView({ source, visualization = 'auto' }) {
  if (!source?.available) return <div className="activity-report-source-empty"><AlertCircle size={18}/><div><strong>No verified {source?.label?.toLowerCase() || 'source data'} yet</strong><p>Add or complete the source records, then return to this section.</p></div></div>;
  const view = sourceView(source, visualization);
  if (view === 'none') return null;
  if (source.type === 'journal' && view === 'summary') return <JournalEvidence source={source}/>;
  if (view === 'bars') return <><SourceMetrics source={source}/><SourceBars source={source}/></>;
  if (view === 'table') return <><SourceMetrics source={source}/><SourceTable source={source}/></>;
  return <div className="activity-report-source-summary"><div className="activity-report-source-heading"><Database size={15}/><strong>Live {source.label.toLowerCase()}</strong></div><SourceMetrics source={source}/>{source.type === 'activity_details' && source.summary?.description && <p>{source.summary.description}</p>}</div>;
}
