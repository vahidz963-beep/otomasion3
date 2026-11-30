import { useMemo, useState } from 'react';
import { BarChart3, CheckCircle2, ClipboardList, Cpu, DollarSign, FileText, FlaskConical, ListChecks, Plus, RefreshCw, Search, Settings, TestTube2, X } from 'lucide-react';
import JalaliDateInput from '../../components/JalaliDateInput';
import ReferralPanel from '../../components/referrals/ReferralPanel';
import SharedFilesPanel from '../../components/shared/SharedFilesPanel';
import { formatJalaliDate, formatJalaliDateTime, formatNumber, formatToman } from '../../lib/formatters';
import { useRndData } from '../../hooks/useRndData';
import { acceptRndOrder, archiveRndProject, createInternalRndProject, createRndStep, createRndTemplate, deleteRndCost, downloadRndExcel, fetchRndWarehouseStore, openRndPrintable, rndSafe, saveRndCost, saveRndTest, saveRndWarehouseItem, setRndStage, updateRndStep, updateRndTemplate } from '../../lib/rndApi';
import './RnDModule.css';
import { getFriendlyErrorMessage, getTechnicalErrorMessage } from '../../lib/errorMessages';

const STATUS_LABELS = { requested: 'درخواست‌شده', design: 'طراحی', prototyping: 'نمونه‌سازی', testing: 'تست', revision_needed: 'نیازمند اصلاح', approved: 'تأیید نهایی', sent_to_production: 'ارسال به تولید', rejected: 'رد/لغو', archived: 'آرشیو' };
const STAGE_STATUS_LABELS = { pending: 'در انتظار', in_progress: 'در حال انجام', completed: 'انجام‌شده', failed: 'ناموفق', skipped: 'ردشده' };
const DELIVERY_LABELS = { completed: 'تکمیل', cancelled: 'لغوشده', late: 'عقب‌افتاده', due_soon: 'نزدیک تحویل', on_track: 'طبق برنامه' };
const PROJECT_TYPE_LABELS = { pcb: 'برد', transformer: 'ترانس/پاور', service: 'خدمات فنی', custom: 'سفارشی' };
const COST_TYPE_LABELS = { labor: 'نفرساعت', material: 'متریال', service: 'خدمات', overhead: 'سربار', test: 'تست' };
const TEST_LABELS = { pending: 'در انتظار', passed: 'قبول', failed: 'رد', needs_revision: 'نیازمند اصلاح' };

export default function RnDModule({ lang = 'fa' }) {
  const data = useRndData();
  const [tab, setTab] = useState('overview');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const selected = useMemo(() => data.projects.find((p) => p.id === selectedId), [data.projects, selectedId]);
  const selectedStages = useMemo(() => data.stages.filter((s) => s.rnd_project_id === selectedId).sort((a,b)=>Number(a.order_index)-Number(b.order_index)), [data.stages, selectedId]);
  const selectedCosts = useMemo(() => data.costs.filter((c) => c.rnd_project_id === selectedId), [data.costs, selectedId]);
  const selectedTests = useMemo(() => data.tests.filter((t) => t.rnd_project_id === selectedId), [data.tests, selectedId]);
  const selectedSummary = useMemo(() => data.costSummary.find((c) => c.rnd_project_id === selectedId), [data.costSummary, selectedId]);

  const filteredProjects = useMemo(() => data.projects.filter((p) => {
    const text = `${p.code || ''} ${p.title_fa || ''} ${p.customer_name || ''} ${p.requester_name || ''} ${p.current_stage_name_fa || ''}`.toLowerCase();
    return !query || text.includes(query.toLowerCase());
  }), [data.projects, query]);

  const kpis = useMemo(() => ({
    incoming: data.incomingOrders.length,
    active: data.projects.filter((p) => !['approved','sent_to_production','archived','rejected'].includes(p.status)).length,
    late: data.projects.filter((p) => p.delivery_status === 'late').length,
    tests: data.tests.filter((t) => ['failed','needs_revision'].includes(t.result)).length,
    costs: data.costSummary.reduce((sum, c) => sum + Number(c.total_cost || 0), 0),
    files: 0,
  }), [data]);

  async function runAction(fn, ok) {
    setBusy(true); setNotice('');
    try { await fn(); setNotice(ok); setModal(null); await data.refetch(); }
    catch (e) { setNotice(getFriendlyErrorMessage(e, 'خطا در عملیات R&D')); }
    finally { setBusy(false); }
  }

  function exportProjects() {
    const headers = ['کد', 'عنوان', 'کد مشتری', 'مشتری/درخواست‌کننده', 'وضعیت', 'مرحله', 'پیشرفت', 'هزینه', 'نفرساعت', 'موعد'];
    const rows = filteredProjects.map((p) => [p.code, p.title_fa, p.customer_code || '—', p.customer_name || p.requester_name || 'داخلی', STATUS_LABELS[p.status] || p.status, p.current_stage_name_fa, `${p.progress_percent || 0}%`, formatMoney(p.actual_total_cost), p.total_man_hours || '—', daysText(p.days_to_delivery, p.delivery_status)]);
    downloadRndExcel('rnd-projects.xls', headers, rows, 'گزارش پروژه‌های R&D');
  }

  function printProjects() {
    const rows = filteredProjects.map((p) => `<tr><td>${safe(p.code)}</td><td>${safe(p.title_fa)}</td><td>${safe(p.customer_code || '—')}</td><td>${safe(p.customer_name || p.requester_name || 'داخلی')}</td><td>${STATUS_LABELS[p.status] || p.status}</td><td>${safe(p.current_stage_name_fa || '—')}</td><td>${formatNumber(p.progress_percent)}٪</td><td>${formatMoney(p.actual_total_cost)}</td></tr>`).join('');
    openRndPrintable('گزارش پروژه‌های R&D', `<h1>گزارش پروژه‌های R&D</h1><table><thead><tr><th>کد</th><th>عنوان</th><th>کد مشتری</th><th>درخواست‌کننده</th><th>وضعیت</th><th>مرحله</th><th>پیشرفت</th><th>هزینه</th></tr></thead><tbody>${rows}</tbody></table>`);
  }

  return <div className="rnd-page" dir="rtl" lang={lang}>
    <header className="rnd-hero"><div><div className="eyebrow">R&D · Projects · Tests · Costs</div><h1>R&D</h1><p>دریافت پروژه از سفارش یا پروژه داخلی، مدیریت مراحل، هزینه‌ها، تست‌ها و فایل‌های اشتراکی برای همه واحدها.</p></div><div className="rnd-actions"><button className="primary" onClick={() => setModal({ type:'internal' })}><Plus size={16}/> پروژه R&D</button><button onClick={() => setTab('flow')}><ListChecks size={16}/> مراحل پروژه</button><button onClick={data.refetch}><RefreshCw size={16}/> به‌روزرسانی</button></div></header>
    {notice && <div className="rnd-message">{notice}</div>}{data.loading && <div className="rnd-message">در حال دریافت اطلاعات R&D...</div>}{data.error && <div className="rnd-message error">{getFriendlyErrorMessage(data.error, 'دریافت اطلاعات R&D با خطا روبه‌رو شد.')}<br /><small dir="ltr">{getTechnicalErrorMessage(data.error)}</small></div>}
    <nav className="rnd-tabs">{[['overview','نمای کلی'],['incoming','تأیید سفارش‌ها'],['flow','مراحل پروژه'],['projects','پروژه‌ها'],['costs','هزینه‌ها'],['tests','تست‌ها'],['refs','ارجاع و اسناد'],['store','انبار R&D'],['settings','تنظیم مراحل']].map(([k,l])=><button key={k} className={tab===k?'active':''} onClick={()=>setTab(k)}>{l}</button>)}</nav>

    {!data.loading && tab==='overview' && <Overview kpis={kpis} projects={data.projects} incoming={data.incomingOrders} setTab={setTab} onSelect={setSelectedId}/>} 
    {!data.loading && tab==='incoming' && <IncomingOrders orders={data.incomingOrders} templates={data.templates} busy={busy} onAccept={(order)=>setModal({type:'accept',order})}/>} 
    {!data.loading && tab==='flow' && <FlowSection projects={filteredProjects} stages={data.stages} selected={selected} selectedStages={selectedStages} selectedCosts={selectedCosts} selectedTests={selectedTests} selectedSummary={selectedSummary} query={query} setQuery={setQuery} busy={busy} onSelect={setSelectedId} onClose={()=>setSelectedId(null)} onSetStage={(stage,status)=>runAction(()=>setRndStage(stage.id,status,`تغییر مرحله ${stageName(stage)}`),'مرحله R&D تغییر کرد.')} onCost={(project)=>setModal({type:'cost',project})} onTest={(project)=>setModal({type:'test',project})} onExport={exportProjects} onPrint={printProjects}/>} 
    {!data.loading && tab==='projects' && <ProjectsList projects={filteredProjects} query={query} setQuery={setQuery} onSelect={setSelectedId} onExport={exportProjects} onPrint={printProjects}/>} 
    {!data.loading && tab==='costs' && <CostsSection projects={data.projects} costs={data.costs} summary={data.costSummary} stock={data.stock} busy={busy} onAdd={(project)=>setModal({type:'cost',project})} onDelete={(cost)=>runAction(()=>deleteRndCost(cost.id,cost.rnd_project_id),'هزینه حذف شد.')} onArchiveProject={(project)=>setModal({type:'archiveProject',project})}/>} 
    {!data.loading && tab==='tests' && <TestsSection tests={data.tests} projects={data.projects} stages={data.stages} onNew={(project)=>setModal({type:'test',project})}/>} 
    {!data.loading && tab==='refs' && <div className="rnd-grid"><ReferralPanel sourceModule="rnd" title="ارجاع و اسناد R&D" defaultTarget="production" /></div>} 
    {!data.loading && tab==='store' && <RndStoreSection notice={notice} setNotice={setNotice} runAction={(fn,msg)=>{setBusy(true);fn().then(()=>{setNotice(msg);}).catch(e=>setNotice(e.message||'خطا')).finally(()=>setBusy(false));}} />} 
    {!data.loading && tab==='settings' && <SettingsSection templates={data.templates} steps={data.templateSteps} busy={busy} onCreateTemplate={(payload)=>runAction(()=>createRndTemplate(payload),'قالب R&D ساخته شد.')} onUpdateTemplate={(id,patch)=>runAction(()=>updateRndTemplate(id,patch),'قالب R&D ذخیره شد.')} onCreateStep={(payload)=>runAction(()=>createRndStep(payload),'مرحله R&D اضافه شد.')} onUpdateStep={(id,patch)=>runAction(()=>updateRndStep(id,patch),'مرحله R&D ذخیره شد.')}/>} 

    {modal?.type==='accept' && <AcceptModal order={modal.order} templates={data.templates} busy={busy} onClose={()=>setModal(null)} onSubmit={(payload)=>runAction(()=>acceptRndOrder(payload),'سفارش وارد R&D شد.')}/>} 
    {modal?.type==='internal' && <InternalProjectModal templates={data.templates} busy={busy} onClose={()=>setModal(null)} onSubmit={(payload)=>runAction(()=>createInternalRndProject(payload),'پروژه داخلی R&D ثبت شد.')}/>} 
    {modal?.type==='cost' && <CostModal project={modal.project || selected} stock={data.stock} busy={busy} onClose={()=>setModal(null)} onSubmit={(payload)=>runAction(()=>saveRndCost(payload),'هزینه R&D ثبت شد.')}/>} 
    {modal?.type==='test' && <TestModal project={modal.project || selected} projects={data.projects} stages={data.stages} busy={busy} onClose={()=>setModal(null)} onSubmit={(payload)=>runAction(()=>saveRndTest(payload),'تست R&D ثبت شد.')}/>} 
    {modal?.type==='archiveProject' && <ArchiveProjectModal project={modal.project} busy={busy} onClose={()=>setModal(null)} onConfirm={(reason)=>runAction(()=>archiveRndProject(modal.project.id, reason),'پروژه از لیست هزینه‌ها بایگانی شد.')} />}
    {selected && tab !== 'flow' && <div className="rnd-drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&setSelectedId(null)}><aside className="rnd-detail-drawer"><RndDetail project={selected} stages={selectedStages} costs={selectedCosts} tests={selectedTests} summary={selectedSummary} busy={busy} onClose={()=>setSelectedId(null)} onSetStage={(stage,status)=>runAction(()=>setRndStage(stage.id,status,`تغییر مرحله ${stageName(stage)}`),'مرحله R&D تغییر کرد.')} onCost={(project)=>setModal({type:'cost',project})} onTest={(project)=>setModal({type:'test',project})}/></aside></div>}
  </div>;
}

function Overview({ kpis, projects, incoming, setTab, onSelect }) {
  const active = projects.filter(p=>!['approved','sent_to_production','archived','rejected'].includes(p.status)).slice(0,8);
  const urgent = projects.filter(p=>p.delivery_status==='late'||p.delivery_status==='due_soon').slice(0,8);
  const done = projects.filter(p=>['approved','sent_to_production'].includes(p.status)).slice(0,8);
  return <>
    <section className="rnd-kpis"><Kpi icon="📥" label="در انتظار تأیید" value={kpis.incoming} warning/><Kpi icon="🔬" label="فعال" value={kpis.active}/><Kpi icon="⚠️" label="عقب‌افتاده" value={kpis.late} danger/><Kpi icon="🧪" label="تست نیازمند توجه" value={kpis.tests} danger/><Kpi icon="💰" label="هزینه کل" value={formatMoney(kpis.cost)} success/></section>
    <div className="rnd-grid three overview-full">
      <section className="rnd-card"><CardTitle icon={CheckCircle2} title="سفارش‌های آماده R&D" action={<button onClick={()=>setTab('incoming')}>تأیید سفارش</button>}/>{incoming.length?<div className="rnd-timeline">{incoming.slice(0,8).map(o=><article key={o.order_id}><strong>{o.order_code} · {o.customer_name}</strong><small>{o.title_fa} · موعد {formatDate(o.expected_delivery_date)}</small></article>)}</div>:<Empty text="سفارش R&D جدیدی نرسیده است."/>}</section>
      <section className="rnd-card"><CardTitle icon={FlaskConical} title="پروژه‌های فعال" action={<button onClick={()=>setTab('flow')}>مراحل پروژه</button>}/>{active.length?<div className="rnd-timeline">{active.map(p=><button key={p.id} className="active-rnd" onClick={()=>onSelect(p.id)}><span><b>{p.code}</b><small>{p.title_fa} · {p.current_stage_name_fa||'—'}</small></span><Status status={p.delivery_status}/></button>)}</div>:<Empty/>}</section>
      <section className="rnd-card"><CardTitle icon={DollarSign} title="هزینه و وضعیت‌های حساس" />{urgent.length?<div className="rnd-timeline">{urgent.map(p=><article key={p.id}><strong>{p.code} · {p.title_fa}</strong><small>{daysText(p.days_to_delivery,p.delivery_status)} · هزینه {formatMoney(p.actual_total_cost)}</small></article>)}</div>:<div className="rnd-timeline">{done.map(p=><article key={p.id}><strong>{p.code} · {p.title_fa}</strong><small>{STATUS_LABELS[p.status]} · هزینه {formatMoney(p.actual_total_cost)}</small></article>)}</div>}</section>
    </div>
  </>;
}
function IncomingOrders({orders,templates,busy,onAccept}){return <section className="rnd-card"><CardTitle icon={CheckCircle2} title="تأیید سفارش‌های R&D رسیده از سفارش‌ها" />{orders.length===0?<Empty text="سفارش جدیدی برای R&D وجود ندارد."/>:<div className="rnd-table-wrap"><table><thead><tr><th>کد سفارش</th><th>مشتری</th><th>عنوان</th><th>موعد</th><th>اقلام</th><th>اولویت</th><th>عملیات</th></tr></thead><tbody>{orders.map(o=><tr key={o.order_id}><td dir="ltr">{o.order_code}</td><td>{o.customer_name}</td><td>{o.title_fa}</td><td>{formatDate(o.expected_delivery_date)}</td><td>{formatNumber(o.item_count)} قلم / {formatNumber(o.total_quantity)}</td><td>{priorityText(o.priority)}</td><td><button disabled={busy} onClick={()=>onAccept(o)}>تأیید و ورود به R&D</button></td></tr>)}</tbody></table></div>}</section>}
function FlowSection({projects,stages,selected,selectedStages,selectedCosts,selectedTests,selectedSummary,query,setQuery,busy,onSelect,onClose,onSetStage,onCost,onTest,onExport,onPrint}){return <section className="rnd-card rnd-flow-workspace"><div className="flow-section-head"><div><CardTitle icon={ListChecks} title="مراحل پروژه R&D"/><p className="muted">نمای خطی پروژه‌ها مثل سفارش‌ها؛ مرحله فعلی، پیشرفت، هزینه و تست.</p></div><div className="filters"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="جست‌وجوی پروژه، مشتری، کد..."/><button onClick={onExport}>Excel</button><button onClick={onPrint}>PDF</button></div></div>{projects.length===0?<Empty/>:<div className="rnd-flow-list">{projects.map(p=>{const ps=stages.filter(s=>s.rnd_project_id===p.id).sort((a,b)=>Number(a.order_index)-Number(b.order_index));return <article key={p.id} className="rnd-flow-card"><div className="flow-card-top"><div><h3>{p.code} · {p.title_fa}</h3><small>{p.customer_name||p.requester_name||'داخلی'} · مرحله فعلی: {p.current_stage_name_fa||'—'}</small></div><div className="flow-badges"><Status status={p.delivery_status}/><span>{STATUS_LABELS[p.status]||p.status}</span></div></div><div className="advanced-progress"><span style={{width:`${Number(p.progress_percent||0)}%`}}/></div><div className="flow-progress-note">پیشرفت: {formatNumber(p.progress_percent)}٪ · هزینه: {formatMoney(p.actual_total_cost)} · نفرساعت: {p.total_man_hours||'—'}</div><div className="stage-stepper">{ps.map((s,i)=><div key={s.id} className={`stage-step ${s.status}`}><div className="stage-dot">{s.status==='completed'?'✓':i+1}</div><small>{stageName(s)}</small></div>)}</div><div className="rnd-flow-footer"><div className="dueBox"><span>{daysText(p.days_to_delivery,p.delivery_status)}</span><b>تا موعد R&D</b><small>{formatDate(p.planned_end)}</small></div><button onClick={()=>onSelect(p.id)}>جزئیات و عملیات</button></div></article>})}</div>}{selected&&<div className="rnd-drawer-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><aside className="rnd-detail-drawer"><RndDetail project={selected} stages={selectedStages} costs={selectedCosts} tests={selectedTests} summary={selectedSummary} busy={busy} onClose={onClose} onSetStage={onSetStage} onCost={onCost} onTest={onTest}/></aside></div>}</section>}
function RndDetail({project,stages,costs,tests,summary,busy,onClose,onSetStage,onCost,onTest}){return <section className="rnd-card detail-card"><CardTitle icon={FileText} title={`جزئیات ${project.code}`} action={<button onClick={onClose}>بستن ×</button>}/><div className="detail-mini-grid"><Info label="درخواست‌کننده" value={project.customer_name||project.requester_name||'داخلی'}/><Info label="وضعیت" value={STATUS_LABELS[project.status]||project.status}/><Info label="مرحله" value={project.current_stage_name_fa}/><Info label="پیشرفت" value={`${formatNumber(project.progress_percent)}٪`}/><Info label="هزینه" value={formatMoney(summary?.total_cost||project.actual_total_cost)}/><Info label="نفرساعت" value={summary?.total_hours||project.total_man_hours}/></div><div className="detail-actions"><button onClick={()=>onCost(project)}>ثبت هزینه</button><button onClick={()=>onTest(project)}>ثبت تست</button></div><section className="detail-block"><h3>مراحل پروژه</h3><div className="stage-buttons">{stages.map(s=><button key={s.id} disabled={busy} className={s.status} onClick={()=>onSetStage(s,s.status==='completed'?'in_progress':'completed')}>{s.order_index}. {stageName(s)} · {STAGE_STATUS_LABELS[s.status]||s.status}</button>)}</div></section><section className="detail-block"><h3>هزینه‌ها</h3>{costs.length?<div className="rnd-table-wrap"><table><thead><tr><th>نوع هزینه</th><th>شرح</th><th>تعداد</th><th>جمع</th><th>نفرساعت</th></tr></thead><tbody>{costs.map(c=><tr key={c.id}><td>{COST_TYPE_LABELS[c.cost_type]||c.cost_type}</td><td>{c.title_fa}</td><td>{formatNumber(c.quantity)} {c.unit}</td><td>{formatMoney(c.total_cost)}</td><td>{c.hours||'—'} ساعت</td></tr>)}</tbody></table></div>:<p className="muted">هزینه‌ای ثبت نشده است.</p>}</section><section className="detail-block"><h3>تست‌ها</h3>{tests.length?<div className="rnd-timeline compact">{tests.map(t=><article key={t.id}><strong>{t.test_title} · {TEST_LABELS[t.result]||t.result}</strong><small>{formatDateTime(t.tested_at)} · {t.result_notes||''}</small></article>)}</div>:<p className="muted">تستی ثبت نشده است.</p>}</section><SharedFilesPanel compact sourceModule="rnd" relatedRecordId={project.id} /></section>}
function ProjectsList({projects,query,setQuery,onSelect,onExport,onPrint}){return <section className="rnd-card"><div className="section-head"><CardTitle icon={ClipboardList} title="لیست کامل پروژه‌های R&D"/><div><button onClick={onExport}>Excel</button><button onClick={onPrint}>PDF</button></div></div><div className="filters"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="جست‌وجو..."/></div><div className="rnd-table-wrap"><table><thead><tr><th>کد</th><th>عنوان</th><th>کد مشتری</th><th>درخواست‌کننده</th><th>وضعیت</th><th>مرحله</th><th>پیشرفت</th><th>هزینه</th><th>عملیات</th></tr></thead><tbody>{projects.map(p=><tr key={p.id}><td dir="ltr">{p.code}</td><td>{p.title_fa}</td><td dir="ltr">{p.customer_code || '—'}</td><td>{p.customer_name||p.requester_name||'داخلی'}</td><td>{STATUS_LABELS[p.status]||p.status}</td><td>{p.current_stage_name_fa||'—'}</td><td>{formatNumber(p.progress_percent)}٪</td><td>{formatMoney(p.actual_total_cost)}</td><td><button onClick={()=>onSelect(p.id)}>جزئیات</button></td></tr>)}</tbody></table></div></section>}
function CostsSection({projects,costs,summary,stock,busy,onAdd,onDelete,onArchiveProject}){
  const visibleProjects = projects.filter((p) => p.status !== 'archived');
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));
  const visibleCosts = costs.filter((c) => visibleProjectIds.has(c.rnd_project_id));
  const projectById=Object.fromEntries(visibleProjects.map(p=>[p.id,p]));
  const summaryById=Object.fromEntries(summary.map(s=>[s.rnd_project_id,s]));
  return <section className="rnd-card costs-workspace"><CardTitle icon={DollarSign} title="هزینه‌های پروژه‌ها"/><div className="cost-project-grid">{visibleProjects.map(p=>{const s=summaryById[p.id]||{};const complete=isRndProjectFinished(p);return <article key={p.id} className={complete?'cost-project-card completed':'cost-project-card'}><header><b>{p.code}</b><div className="cost-card-actions"><button onClick={()=>onAdd(p)}>＋ افزودن هزینه</button><button className="danger" disabled={busy || !complete} title={complete?'حذف امن از لیست هزینه‌ها':'این گزینه فقط بعد از پایان مراحل پروژه فعال می‌شود.'} onClick={()=>onArchiveProject(p)}>حذف سفارش</button></div></header><p>{p.title_fa}</p><div className="detail-mini-grid"><Info label="کل هزینه" value={formatMoney(s.total_cost||0)}/><Info label="نفرساعت" value={s.total_hours||0}/><Info label="متریال" value={formatMoney(s.material_cost||0)}/></div><small className={complete?'cost-complete-note':'cost-pending-note'}>{complete?'پروژه پایان یافته؛ امکان حذف/بایگانی از لیست هزینه‌ها فعال است.':'تا پایان مراحل پروژه، حذف سفارش از هزینه‌ها غیرفعال است.'}</small></article>})}</div>{visibleCosts.length===0?<Empty/>:<div className="rnd-table-wrap"><table><thead><tr><th>پروژه</th><th>نوع</th><th>شرح</th><th>تعداد</th><th>قیمت</th><th>جمع</th><th>ساعت</th><th>عملیات</th></tr></thead><tbody>{visibleCosts.map(c=><tr key={c.id}><td>{projectById[c.rnd_project_id]?.code||'—'}</td><td>{COST_TYPE_LABELS[c.cost_type]}</td><td>{c.title_fa}</td><td>{formatNumber(c.quantity)} {c.unit}</td><td>{formatMoney(c.unit_cost)}</td><td>{formatMoney(c.total_cost)}</td><td>{c.hours||'—'}</td><td><button disabled={busy} onClick={()=>onDelete(c)}>حذف هزینه</button></td></tr>)}</tbody></table></div>}</section>}
function isRndProjectFinished(project){return ['approved','sent_to_production'].includes(project?.status)||project?.delivery_status==='completed'||Number(project?.progress_percent||0)>=100}
function TestsSection({tests,projects,stages,onNew}){const projectById=Object.fromEntries(projects.map(p=>[p.id,p]));return <section className="rnd-card"><div className="section-head"><CardTitle icon={TestTube2} title="تست‌های R&D"/><button onClick={()=>onNew()}>＋ ثبت تست</button></div>{tests.length===0?<Empty/>:<div className="rnd-table-wrap"><table><thead><tr><th>پروژه</th><th>عنوان تست</th><th>نوع</th><th>نتیجه</th><th>مدت</th><th>شرایط</th><th>شرح نتیجه</th><th>تاریخ</th></tr></thead><tbody>{tests.map(t=><tr key={t.id}><td>{projectById[t.rnd_project_id]?.code||'—'}</td><td>{t.test_title}</td><td>{t.test_type||'—'}</td><td>{TEST_LABELS[t.result]||t.result}</td><td>{t.test_duration_hours||'—'}</td><td>{t.test_conditions||'—'}</td><td>{t.result_notes||'—'}</td><td>{formatDateTime(t.tested_at)}</td></tr>)}</tbody></table></div>}</section>}
function SettingsSection({templates,steps,busy,onCreateTemplate,onUpdateTemplate,onCreateStep,onUpdateStep}){const [selectedId,setSelectedId]=useState(templates[0]?.id||'');const [newTemplate,setNewTemplate]=useState({nameFa:'',projectType:'custom',stageCount:6});const [newStep,setNewStep]=useState({stage_key:'',stage_name_fa:'',stage_order:1,responsible_role:'rnd'});const selected=templates.find(t=>t.id===selectedId)||templates[0];const selectedSteps=steps.filter(s=>s.template_id===selected?.id).sort((a,b)=>Number(a.stage_order)-Number(b.stage_order));function submitTemplate(e){e.preventDefault();if(newTemplate.nameFa.trim())onCreateTemplate(newTemplate);setNewTemplate({nameFa:'',projectType:'custom',stageCount:6})}function submitStep(e){e.preventDefault();if(!selected||!newStep.stage_key||!newStep.stage_name_fa)return;onCreateStep({template_id:selected.id,stage_key:newStep.stage_key,stage_order:Number(newStep.stage_order||selectedSteps.length+1),stage_name_fa:newStep.stage_name_fa,stage_name_en:newStep.stage_key,responsible_role:newStep.responsible_role||null,is_active:true});setNewStep({stage_key:'',stage_name_fa:'',stage_order:selectedSteps.length+2,responsible_role:'rnd'})}return <section className="rnd-card configurable-stages"><CardTitle icon={Settings} title="تنظیم قالب‌ها و مراحل R&D"/><p className="muted">قالب‌های R&D با ۴ تا ۱۵ مرحله قابل ساخت و ویرایش هستند.</p><form className="new-template-form" onSubmit={submitTemplate}><input value={newTemplate.nameFa} onChange={e=>setNewTemplate({...newTemplate,nameFa:e.target.value})} placeholder="نام قالب جدید R&D"/><select value={newTemplate.projectType} onChange={e=>setNewTemplate({...newTemplate,projectType:e.target.value})}>{Object.entries(PROJECT_TYPE_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><select value={newTemplate.stageCount} onChange={e=>setNewTemplate({...newTemplate,stageCount:Number(e.target.value)})}>{Array.from({length:12}).map((_,i)=><option key={i+4} value={i+4}>{i+4} مرحله</option>)}</select><button disabled={busy} type="submit">＋ ساخت قالب</button></form><div className="template-settings-grid"><aside className="template-list-panel"><h3>قالب‌های R&D</h3>{templates.map(t=><button key={t.id} className={selected?.id===t.id?'active':''} onClick={()=>setSelectedId(t.id)}><b>{t.name_fa}</b><span>{PROJECT_TYPE_LABELS[t.project_type]||t.project_type} · {t.is_active?'فعال':'غیرفعال'} · {steps.filter(s=>s.template_id===t.id&&s.is_active).length} مرحله</span></button>)}</aside><div className="template-editor-panel">{selected&&<><div className="template-editor-head"><div><h3>{selected.name_fa}</h3><p>{PROJECT_TYPE_LABELS[selected.project_type]||selected.project_type}</p></div><button onClick={()=>onUpdateTemplate(selected.id,{is_active:!selected.is_active})}>{selected.is_active?'غیرفعال کردن':'فعال کردن'}</button></div><div className="stage-preview-line">{selectedSteps.filter(s=>s.is_active).map((s,i)=><span key={s.id}><i>{i+1}</i>{s.stage_name_fa}</span>)}</div><div className="rnd-table-wrap"><table><thead><tr><th>ترتیب</th><th>کلید</th><th>نام مرحله</th><th>مسئول</th><th>مواد</th><th>تست</th><th>فعال</th><th>ذخیره</th></tr></thead><tbody>{selectedSteps.map(s=><StepRow key={s.id} step={s} busy={busy} onSave={onUpdateStep}/>)}</tbody></table></div><form className="add-stage-form" onSubmit={submitStep}><input dir="ltr" value={newStep.stage_key} onChange={e=>setNewStep({...newStep,stage_key:e.target.value.replace(/\s+/g,'_')})} placeholder="stage_key"/><input value={newStep.stage_name_fa} onChange={e=>setNewStep({...newStep,stage_name_fa:e.target.value})} placeholder="نام مرحله"/><input type="number" value={newStep.stage_order} onChange={e=>setNewStep({...newStep,stage_order:e.target.value})}/><select value={newStep.responsible_role} onChange={e=>setNewStep({...newStep,responsible_role:e.target.value})}><option value="rnd">R&D</option><option value="production">تولید</option><option value="warehouse">انبار</option><option value="accountant">مالی</option></select><button type="submit">افزودن مرحله</button></form></>}</div></div></section>}
function StepRow({step,busy,onSave}){const [row,setRow]=useState({...step});return <tr><td><input type="number" value={row.stage_order} onChange={e=>setRow({...row,stage_order:e.target.value})}/></td><td dir="ltr">{step.stage_key}</td><td><input value={row.stage_name_fa} onChange={e=>setRow({...row,stage_name_fa:e.target.value})}/></td><td><select value={row.responsible_role||''} onChange={e=>setRow({...row,responsible_role:e.target.value||null})}><option value="rnd">R&D</option><option value="production">تولید</option><option value="warehouse">انبار</option><option value="accountant">مالی</option></select></td><td><input type="checkbox" checked={row.requires_material} onChange={e=>setRow({...row,requires_material:e.target.checked})}/></td><td><input type="checkbox" checked={row.requires_test} onChange={e=>setRow({...row,requires_test:e.target.checked})}/></td><td><input type="checkbox" checked={row.is_active} onChange={e=>setRow({...row,is_active:e.target.checked})}/></td><td><button disabled={busy} onClick={()=>onSave(step.id,{stage_order:Number(row.stage_order),stage_name_fa:row.stage_name_fa,responsible_role:row.responsible_role||null,requires_material:row.requires_material,requires_test:row.requires_test,is_active:row.is_active})}>ذخیره</button></td></tr>}
function AcceptModal({order,templates,busy,onClose,onSubmit}){const active=templates.filter(t=>t.is_active);const [form,setForm]=useState({templateId:active[0]?.id||'',titleFa:order.title_fa||'',requesterName:order.customer_name||'',notes:''});return <Modal title="تأیید سفارش برای R&D" onClose={onClose}><form onSubmit={e=>{e.preventDefault();onSubmit({orderId:order.order_id,...form})}}><div className="form-grid"><label><span>سفارش</span><input readOnly value={`${order.order_code} · ${order.customer_name}`}/></label><label><span>قالب R&D</span><select value={form.templateId} onChange={e=>setForm({...form,templateId:e.target.value})}>{active.map(t=><option key={t.id} value={t.id}>{t.name_fa}</option>)}</select></label><label><span>عنوان پروژه</span><input value={form.titleFa} onChange={e=>setForm({...form,titleFa:e.target.value})} required/></label><label><span>درخواست‌کننده</span><input value={form.requesterName} onChange={e=>setForm({...form,requesterName:e.target.value})}/></label><label className="full"><span>یادداشت</span><textarea value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/></label></div><div className="modal-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy} type="submit">تأیید و ورود به R&D</button></div></form></Modal>}
function InternalProjectModal({templates,busy,onClose,onSubmit}){const active=templates.filter(t=>t.is_active);const [form,setForm]=useState({templateId:active[0]?.id||'',titleFa:'',requesterName:'داخلی',requirements:'',notes:''});return <Modal title="پروژه داخلی R&D" onClose={onClose}><form onSubmit={e=>{e.preventDefault();onSubmit(form)}}><div className="form-grid"><label><span>عنوان پروژه</span><input value={form.titleFa} onChange={e=>setForm({...form,titleFa:e.target.value})} required/></label><label><span>قالب R&D</span><select value={form.templateId} onChange={e=>setForm({...form,templateId:e.target.value})}>{active.map(t=><option key={t.id} value={t.id}>{t.name_fa}</option>)}</select></label><label><span>درخواست‌کننده</span><input value={form.requesterName} onChange={e=>setForm({...form,requesterName:e.target.value})}/></label><label className="full"><span>نیازمندی</span><textarea value={form.requirements} onChange={e=>setForm({...form,requirements:e.target.value})}/></label><label className="full"><span>یادداشت فنی</span><textarea value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/></label></div><div className="modal-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy} type="submit">ثبت پروژه داخلی</button></div></form></Modal>}
function CostModal({project,stock,busy,onClose,onSubmit}){const [form,setForm]=useState({rnd_project_id:project?.id||'',cost_type:'labor',warehouse_item_id:'',title_fa:'نفرساعت طراحی',quantity:1,unit:'ساعت',unit_cost:0,hours:1,note:''});function selectStock(id){const item=stock.find(s=>s.item_id===id);setForm({...form,warehouse_item_id:id,title_fa:item?.item_name_fa||form.title_fa,unit:item?.unit||form.unit,unit_cost:item?.unit_price_estimate||form.unit_cost})}return <Modal title="ثبت هزینه R&D" onClose={onClose}><form onSubmit={e=>{e.preventDefault();onSubmit({projectId:form.rnd_project_id,item:form})}}><div className="form-grid"><label><span>پروژه</span><input readOnly value={project?.code||'—'}/></label><label><span>نوع هزینه</span><select value={form.cost_type} onChange={e=>setForm({...form,cost_type:e.target.value})}>{Object.entries(COST_TYPE_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label><span>کالا از انبار</span><select value={form.warehouse_item_id} onChange={e=>selectStock(e.target.value)}><option value="">بدون کالا</option>{stock.map(s=><option key={s.item_id} value={s.item_id}>{s.item_code} · {s.item_name_fa}</option>)}</select></label><label><span>شرح</span><input value={form.title_fa} onChange={e=>setForm({...form,title_fa:e.target.value})} required/></label><label><span>تعداد</span><input type="number" value={form.quantity} onChange={e=>setForm({...form,quantity:e.target.value})}/></label><label><span>واحد</span><input value={form.unit} onChange={e=>setForm({...form,unit:e.target.value})}/></label><label><span>قیمت واحد ریال</span><input type="number" value={form.unit_cost} onChange={e=>setForm({...form,unit_cost:e.target.value})}/></label><label><span>ساعت مصرفی</span><input type="number" value={form.hours} onChange={e=>setForm({...form,hours:e.target.value})}/></label><label className="full"><span>یادداشت</span><textarea value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label></div><div className="modal-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy} type="submit">ثبت هزینه</button></div></form></Modal>}
function ArchiveProjectModal({project,busy,onClose,onConfirm}){const [reason,setReason]=useState('پروژه R&D به پایان رسیده و از لیست هزینه‌ها حذف/بایگانی می‌شود.');return <Modal title="حذف سفارش از هزینه‌های R&D" onClose={onClose}><div className="confirm-box danger"><p>آیا مطمئن هستید می‌خواهید پروژه «{project?.code} · {project?.title_fa}» از لیست هزینه‌ها حذف شود؟</p><p className="muted">این حذف امن است؛ پروژه و تاریخچه واقعاً پاک نمی‌شود و فقط بایگانی می‌شود تا بعداً قابل پیگیری باشد.</p><textarea value={reason} onChange={e=>setReason(e.target.value)} placeholder="دلیل حذف/بایگانی..."/><div className="modal-actions"><button type="button" onClick={onClose}>انصراف</button><button className="danger" disabled={busy} onClick={()=>onConfirm(reason)}>تأیید حذف سفارش</button></div></div></Modal>}
function TestModal({project,projects,stages,busy,onClose,onSubmit}){const projectId=project?.id||projects[0]?.id||'';const [form,setForm]=useState({rnd_project_id:projectId,stage_id:'',test_title:'تست نمونه',test_type:'functional',result:'pending',quantity_tested:'',test_duration_hours:'',test_conditions:'',result_notes:''});const projectStages=stages.filter(s=>s.rnd_project_id===form.rnd_project_id);return <Modal title="ثبت تست R&D" onClose={onClose}><form onSubmit={e=>{e.preventDefault();onSubmit(form)}}><div className="form-grid"><label><span>پروژه</span><select value={form.rnd_project_id} onChange={e=>setForm({...form,rnd_project_id:e.target.value,stage_id:''})}>{projects.map(p=><option key={p.id} value={p.id}>{p.code} · {p.title_fa}</option>)}</select></label><label><span>مرحله</span><select value={form.stage_id} onChange={e=>setForm({...form,stage_id:e.target.value})}><option value="">بدون مرحله</option>{projectStages.map(s=><option key={s.id} value={s.id}>{s.order_index}. {stageName(s)}</option>)}</select></label><label><span>عنوان تست</span><input value={form.test_title} onChange={e=>setForm({...form,test_title:e.target.value})} required/></label><label><span>نوع تست</span><input value={form.test_type} onChange={e=>setForm({...form,test_type:e.target.value})}/></label><label><span>نتیجه</span><select value={form.result} onChange={e=>setForm({...form,result:e.target.value})}>{Object.entries(TEST_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label><span>تعداد تست</span><input type="number" value={form.quantity_tested} onChange={e=>setForm({...form,quantity_tested:e.target.value})}/></label><label><span>مدت تست ساعت</span><input type="number" value={form.test_duration_hours} onChange={e=>setForm({...form,test_duration_hours:e.target.value})}/></label><label className="full"><span>شرایط تست</span><textarea value={form.test_conditions} onChange={e=>setForm({...form,test_conditions:e.target.value})}/></label><label className="full"><span>نتیجه و توضیحات</span><textarea value={form.result_notes} onChange={e=>setForm({...form,result_notes:e.target.value})}/></label></div><div className="modal-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy} type="submit">ثبت تست</button></div></form></Modal>}
function Modal({title,onClose,children}){return <div className="rnd-modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><div className="rnd-modal"><header><h3>{title}</h3><button onClick={onClose}><X size={18}/></button></header><div>{children}</div></div></div>}
function CardTitle({icon:Icon,title,action}){return <div className="rnd-card-title"><span><Icon size={18}/><b>{title}</b></span>{action}</div>}
function Kpi({icon,label,value,danger,warning,success}){return <div className={`rnd-kpi ${danger?'danger':warning?'warning':success?'success':''}`}><i>{icon}</i><span>{label}</span><b>{value}</b></div>}
function Empty({text='داده‌ای برای نمایش نیست.'}){return <div className="rnd-empty">{text}</div>}
function Info({label,value}){return <div className="info"><span>{label}</span><b>{value||'—'}</b></div>}
function Status({status}){return <span className={`status-pill ${status}`}>{DELIVERY_LABELS[status]||status||'—'}</span>}
function formatDate(v){return formatJalaliDate(v)}function formatDateTime(v){return formatJalaliDateTime(v)}function formatMoney(v){return formatToman(v,'fa')}function safe(v){return rndSafe(v)}function stageName(s){return s.custom_name_fa||s.stage_name_fa||s.custom_stage_type||'مرحله'}function daysText(days,status){if(status==='completed')return'تکمیل';if(status==='cancelled')return'لغوشده';if(days==null)return'—';if(days<0)return`${formatNumber(Math.abs(days))} روز تأخیر`;if(days===0)return'امروز';return`${formatNumber(days)} روز مانده`}function priorityText(v){return Number(v)===1?'فوری':Number(v)===3?'کم‌اهمیت':'عادی'}

/* ================= انبار R&D — همان انبار اصلی با هویت R&D (mig 157) ================= */
function RndStoreSection({ notice, setNotice, runAction }) {
  const [rows, setRows] = useState(null);
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState(null); // null | {} (جدید) | row (ویرایش)

  async function reload() { setRows(await fetchRndWarehouseStore()); }
  useEffect(() => { reload().catch((e) => setNotice(e.message || 'خطا در بارگذاری انبار R&D')); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows || [];
    return (rows || []).filter((r) => `${r.item_code || ''} ${r.item_name_fa || ''} ${r.location || ''}`.toLowerCase().includes(needle));
  }, [rows, query]);

  const totals = useMemo(() => {
    const list = rows || [];
    return {
      count: list.length,
      value: list.reduce((sum, r) => sum + Number(r.current_qty || 0) * Number(r.current_sale_rial || 0), 0),
      low: list.filter((r) => r.is_low_stock).length,
    };
  }, [rows]);

  return <section className="rnd-grid">
    <div className="rnd-kpis">
      <div><small>اقلام R&D</small><b>{formatNumber(totals.count)}</b></div>
      <div><small>ارزش ریالی کل (قیمت روز)</small><b dir="ltr">{new Intl.NumberFormat('fa-IR').format(Math.round(totals.value))} ریال</b></div>
      <div className={totals.low ? 'warn' : ''}><small>کم‌موجود</small><b>{formatNumber(totals.low)}</b></div>
      <div className="rnd-store-actions"><button className="primary" onClick={() => setEditor({})}><Plus size={15}/> کالای جدید R&D</button><button onClick={() => runAction(reload, 'فهرست انبار R&D به‌روزرسانی شد.')}><RefreshCw size={15}/> به‌روزرسانی</button></div>
    </div>
    <p className="rnd-store-hint">ورود کالاهای R&D با همان اسناد ورود انبار انجام می‌شود؛ کافی است گروه کالا «R&D» یا کد آن با «RD-» شروع شود تا خودکار در همین بخش نمایش داده شود — جریان ورود جداگانه‌ای لازم نیست.</p>
    {notice && <div className="rnd-notice">{notice}</div>}
    <div className="toolbar-line"><input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="جست‌وجوی کد، نام یا مکان کالای R&D..."/></div>
    {rows === null ? <p className="muted">در حال دریافت کالاهای R&D...</p> : filtered.length === 0 ? <p className="muted">هنوز کالایی با برچسب R&D ثبت نشده است؛ با «کالای جدید R&D» اولین قلم را بسازید.</p> : <div className="rnd-table-wrap"><table className="rnd-table">
      <thead><tr><th>کد</th><th>کالا</th><th>واحد</th><th>مکان</th><th>موجودی</th><th>رزرو</th><th>آزاد</th><th>قیمت ریالی (روز)</th><th>مصرف R&D</th><th>وضعیت</th><th></th></tr></thead>
      <tbody>{filtered.map((r) => <tr key={r.item_id} className={r.is_low_stock ? 'overdue' : ''}>
        <td dir="ltr"><span className="code-pill">{r.item_code}</span></td>
        <td><b>{r.item_name_fa}</b></td>
        <td>{r.unit}</td>
        <td>{r.location || '—'}</td>
        <td><b>{formatNumber(r.current_qty)}</b></td>
        <td className={Number(r.reserved_qty) > 0 ? 'negative' : ''}>{formatNumber(r.reserved_qty || 0)}</td>
        <td className="positive">{formatNumber(r.available_qty || 0)}</td>
        <td dir="ltr">{Number(r.current_sale_rial) > 0 ? `${new Intl.NumberFormat('fa-IR').format(Math.round(Number(r.current_sale_rial)))} ریال` : '—'}</td>
        <td>{formatNumber(r.rnd_consumed_qty || 0)} {r.unit}</td>
        <td>{r.is_low_stock ? <span className="low-badge">کم‌موجود</span> : <span className="ok-badge">موجود</span>}</td>
        <td><button onClick={() => setEditor(r)}>ویرایش / ورود</button></td>
      </tr>)}</tbody>
    </table></div>}
    {editor && <RndStoreItemModal row={editor} busy={notice.includes('در حال')} onClose={() => setEditor(null)} onSaved={(msg) => { setEditor(null); runAction(reload, msg); }} />}
  </section>;
}

function RndStoreItemModal({ row, onClose, onSaved }) {
  const isNew = !row?.item_id;
  const [form, setForm] = useState({
    item_code: row?.item_code || '',
    item_name_fa: row?.item_name_fa || '',
    unit: row?.unit || 'عدد',
    location: row?.location || '',
    min_stock_threshold: row?.min_stock_threshold ?? 0,
    receive_qty: '',
    receive_note: '',
    price_currency: 'CNY',
    base_cost_price: '',
    base_sale_price: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function patch(key, value) { setForm((c) => ({ ...c, [key]: value })); }
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const payload = { id: row?.item_id || '', item_code: form.item_code, item_name_fa: form.item_name_fa, unit: form.unit, location: form.location, min_stock_threshold: form.min_stock_threshold };
      if (Number(form.receive_qty) > 0) { payload.receive_qty = form.receive_qty; payload.receive_note = form.receive_note; }
      if (!isNew && String(form.price_currency).toUpperCase() !== row?.price_currency && Number(form.base_cost_price) >= 0 && Number(form.base_sale_price) >= 0 && (Number(form.base_cost_price) > 0 || Number(form.base_sale_price) > 0)) { payload.price_currency = form.price_currency; payload.base_cost_price = form.base_cost_price; payload.base_sale_price = form.base_sale_price; }
      if (isNew && Number(form.base_cost_price) > 0) { payload.price_currency = form.price_currency; payload.base_cost_price = form.base_cost_price; payload.base_sale_price = form.base_sale_price; }
      const saved = await saveRndWarehouseItem(payload);
      onSaved(isNew ? `کالای ${saved?.item_code || ''} در انبار R&D ثبت شد.` : 'کالای R&D ویرایش/ورود شد.');
    } catch (err) { setError(err.message || 'خطا'); } finally { setBusy(false); }
  }
  return <div className="rnd-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div className="rnd-modal" role="dialog" aria-modal="true">
      <header><h3>{isNew ? 'کالای جدید انبار R&D' : `${row.item_code} — ویرایش / ورود موجودی`}</h3><button type="button" aria-label="بستن" onClick={onClose}>×</button></header>
      <form onSubmit={submit} className="rnd-modal-body">
        <div className="rnd-form-grid">
          <label className="rnd-field"><span>کد کالا {isNew ? '(خالی = خودکار RD-####)' : ''}</span><input dir="ltr" value={form.item_code} readOnly={!isNew} onChange={(e) => patch('item_code', e.target.value)}/></label>
          <label className="rnd-field"><span>نام کالا</span><input required value={form.item_name_fa} onChange={(e) => patch('item_name_fa', e.target.value)}/></label>
          <label className="rnd-field"><span>واحد</span><select value={form.unit} onChange={(e) => patch('unit', e.target.value)}><option>عدد</option><option>متر</option><option>گرم</option><option>ست</option><option>برگه</option></select></label>
          <label className="rnd-field"><span>مکان در انبار</span><input value={form.location} onChange={(e) => patch('location', e.target.value)}/></label>
          <label className="rnd-field"><span>نقطه سفارش</span><input type="number" min="0" step="1" value={form.min_stock_threshold} onChange={(e) => patch('min_stock_threshold', e.target.value)}/></label>
          <label className="rnd-field"><span>{isNew ? 'موجودی اولیه' : 'ورود موجودی جدید'}</span><input type="number" min="0" step="0.01" value={form.receive_qty} onChange={(e) => patch('receive_qty', e.target.value)}/></label>
          {!isNew && <label className="rnd-field full"><span>یادداشت ورود</span><input value={form.receive_note} onChange={(e) => patch('receive_note', e.target.value)} placeholder="مثلاً رسید خرید R&D"/></label>}
          {isNew && <><label className="rnd-field"><span>ارز قیمت</span><select value={form.price_currency} onChange={(e) => patch('price_currency', e.target.value)}><option value="CNY">یوان</option><option value="USD">دلار</option></select></label>
          <label className="rnd-field"><span>بهای خرید</span><input type="number" min="0" step="0.01" value={form.base_cost_price} onChange={(e) => patch('base_cost_price', e.target.value)}/></label>
          <label className="rnd-field"><span>بهای فروش</span><input type="number" min="0" step="0.01" value={form.base_sale_price} onChange={(e) => patch('base_sale_price', e.target.value)}/></label></>}
        </div>
        {error && <p className="rnd-error">{error}</p>}
        <footer><button type="button" onClick={onClose}>انصراف</button><button type="submit" className="primary" disabled={busy}>{busy ? 'در حال ثبت…' : 'ثبت در انبار R&D'}</button></footer>
      </form>
    </div>
  </div>;
}
