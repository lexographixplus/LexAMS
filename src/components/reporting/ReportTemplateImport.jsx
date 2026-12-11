import { useMemo, useState } from 'react';
import { FileUp, X } from 'lucide-react';
import { buildTemplateFromDocx } from '../../lib/docxImport';

export default function ReportTemplateImport({ source, fileName, onClose, onUse }) {
  const [includeSubheadings, setIncludeSubheadings] = useState(false);
  const [textAs, setTextAs] = useState('starter_text');
  const { template, warnings } = useMemo(() => buildTemplateFromDocx(source, { includeSubheadings, textAs }), [source, includeSubheadings, textAs]);

  return <div className="activity-report-modal-backdrop">
    <section className="activity-report-modal" role="dialog" aria-modal="true" aria-labelledby="report-template-import-title">
      <header><div><span>Import from Word</span><h3 id="report-template-import-title">Review the imported sections</h3><p>{fileName}</p></div><button onClick={onClose} aria-label="Close"><X size={18}/></button></header>
      <div className="activity-report-modal-body">
        <div className="activity-report-form-grid">
          {source.hasSubheadings && <label className="wide"><span>Sections</span><select value={includeSubheadings ? 'all' : 'main'} onChange={event => setIncludeSubheadings(event.target.value === 'all')}><option value="main">Main headings only</option><option value="all">Main headings and subheadings</option></select></label>}
          <label className="wide"><span>Use the text under each heading as</span><select value={textAs} onChange={event => setTextAs(event.target.value)}><option value="starter_text">Starter text: appears in every new report</option><option value="instructions">Writing instructions: guides the author only</option></select></label>
        </div>
        {warnings.length > 0 && <div className="activity-report-message commercial activity-report-import-warnings"><ul>{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></div>}
        <div className="activity-report-template-preview"><strong>{template.name}</strong><p>{template.sections.length} section{template.sections.length === 1 ? '' : 's'} found</p><div>{template.sections.map((section, index) => <span key={index}>{section.title}</span>)}</div></div>
      </div>
      <footer><span/><div><button className="secondary" onClick={onClose}>Cancel</button><button className="primary" onClick={() => onUse(template)}><FileUp size={14}/>Open in editor</button></div></footer>
    </section>
  </div>;
}
