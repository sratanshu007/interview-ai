import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ResumeRecord } from '../../shared/types';
import { Button, Card, Chip, EmptyState, Icon, Toggle, cx } from '../components/ui';
import { controller, useApp } from '../core/controller';

function ProfileSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <Card title={`${title} (${count})`}>
      {count === 0 ? <p className="text-xs text-muted">Nothing detected in this section.</p> : children}
    </Card>
  );
}

function ProfileView({ r }: { r: ResumeRecord }) {
  const p = r.profile;
  return (
    <div className="grid gap-3">
      <Card>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h3 className="text-base font-semibold">{p.name ?? 'Name not detected'}</h3>
          {p.email && <span className="text-xs text-muted">{p.email}</span>}
          <span className="ml-auto text-xs text-muted">{r.charCount.toLocaleString()} characters read</span>
        </div>
      </Card>
      <ProfileSection title="Skills" count={p.skills.length}>
        <div className="flex flex-wrap gap-1.5">{p.skills.map((s) => <Chip key={s} tone="accent">{s}</Chip>)}</div>
      </ProfileSection>
      <ProfileSection title="Technologies" count={p.technologies.length}>
        <div className="flex flex-wrap gap-1.5">{p.technologies.map((s) => <Chip key={s}>{s}</Chip>)}</div>
      </ProfileSection>
      <ProfileSection title="Experience" count={p.experience.length}>
        <ul className="space-y-3">
          {p.experience.map((e, i) => (
            <li key={i}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="selectable text-[13px] font-medium">{e.heading}</span>
                {e.period && <Chip>{e.period}</Chip>}
              </div>
              {e.details.length > 0 && (
                <ul className="selectable ml-4 mt-1 list-disc space-y-0.5 text-[13px] text-muted marker:text-accent">
                  {e.details.map((d, j) => <li key={j}>{d}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </ProfileSection>
      <ProfileSection title="Projects" count={p.projects.length}>
        <ul className="space-y-3">
          {p.projects.map((pr, i) => (
            <li key={i}>
              <span className="selectable text-[13px] font-medium">{pr.name}</span>
              {pr.technologies.length > 0 && <span className="ml-2 inline-flex flex-wrap gap-1">{pr.technologies.map((t) => <Chip key={t}>{t}</Chip>)}</span>}
              {pr.details.length > 0 && (
                <ul className="selectable ml-4 mt-1 list-disc space-y-0.5 text-[13px] text-muted marker:text-accent">
                  {pr.details.map((d, j) => <li key={j}>{d}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </ProfileSection>
      <ProfileSection title="Education" count={p.education.length}>
        <ul className="space-y-2">
          {p.education.map((e, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-2">
              <span className="selectable text-[13px]">{e.heading}</span>
              {e.period && <Chip>{e.period}</Chip>}
            </li>
          ))}
        </ul>
      </ProfileSection>
      <ProfileSection title="Achievements" count={p.achievements.length}>
        <ul className="selectable ml-4 list-disc space-y-0.5 text-[13px] text-muted marker:text-accent">
          {p.achievements.map((a, i) => <li key={i}>{a}</li>)}
        </ul>
      </ProfileSection>
    </div>
  );
}

export function ResumeView() {
  const resumes = useApp((s) => s.resumes);
  const settings = useApp((s) => s.settings);
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [viewId, setViewId] = useState<number | null>(null);
  const shown = resumes.find((r) => r.id === viewId) ?? resumes.find((r) => r.active) ?? resumes[0];

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    await controller.uploadResume(file);
    setBusy(false);
    setViewId(null);
    if (input.current) input.current.value = '';
  };

  return (
    <div className="mx-auto grid max-w-4xl gap-4 p-4">
      <Card title="Resume context">
        <div
          onDragOver={(e) => (e.preventDefault(), setDrag(true))}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void upload(e.dataTransfer.files[0]);
          }}
          className={cx('grid place-items-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors', drag ? 'border-accent bg-accent-soft' : 'border-line bg-surface2')}
        >
          <Icon name="upload" size={22} className="mb-2 text-accent" />
          <p className="text-sm font-medium">{busy ? 'Reading your resume…' : 'Drop a PDF or DOCX resume here'}</p>
          <p className="mb-3 text-xs text-muted">Skills, experience, projects, education, technologies and achievements are extracted on this device.</p>
          <input ref={input} id="resume-file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} />
          <Button variant="primary" icon="upload" disabled={busy} onClick={() => input.current?.click()}>
            Choose file
          </Button>
        </div>
        <div className="mt-3 border-t border-line pt-2">
          <Toggle
            checked={settings?.answer.useResume ?? true}
            onChange={(useResume) => void controller.updateSettings({ answer: { useResume } })}
            label="Personalise answers with my resume"
            hint="Answers only use facts found in the resume — they never invent employers, projects or numbers."
          />
        </div>
      </Card>

      {resumes.length === 0 ? (
        <EmptyState icon="file" title="No resume yet">
          Upload one to get answers that mention your real projects and skills. Scanned/image-only PDFs can’t be read — export a text-based PDF or DOCX.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Uploaded resumes">
            {resumes.map((r) => (
              <div key={r.id} className={cx('flex items-center gap-1 rounded-lg border px-2 py-1', shown?.id === r.id ? 'border-accent/50 bg-accent-soft' : 'border-line bg-surface')}>
                <button type="button" role="tab" aria-selected={shown?.id === r.id} onClick={() => setViewId(r.id)} className="no-drag flex items-center gap-1.5 text-[13px]">
                  <Icon name="file" size={14} />
                  {r.fileName}
                  {r.active && <Chip tone="ok">active</Chip>}
                </button>
                {!r.active && (
                  <Button size="sm" variant="ghost" onClick={() => void controller.activateResume(r.id)}>
                    Use
                  </Button>
                )}
                <button type="button" aria-label={`Delete ${r.fileName}`} onClick={() => void controller.deleteResume(r.id)} className="no-drag p-1 text-muted hover:text-danger">
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
          </div>
          {shown && <ProfileView r={shown} />}
        </>
      )}
    </div>
  );
}
