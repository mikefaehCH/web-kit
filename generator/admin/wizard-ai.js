import { mountAssistant, createAssistantRequest } from '../ai/widget.js';
import { applyWizardProposal } from '../ai/wizard-contract.js';
import { COLLECTION_PROFILE } from '../modules/planner-profiles.js';
import { renderSections } from '../modules/sections-renderer.js';
import { makeSiteFromBrief } from './site-schema.js';
import { briefFromSentence } from './quick-brief.js';
import liveSettings from './wizard-ai-settings.js';

const initialFields = [
  { id: 'datum', label: 'Datum', type: 'date' },
  { id: 'dauer', label: 'Dauer in Minuten', type: 'number' },
  { id: 'notiz', label: 'Notiz', type: 'text' },
];
const trainingField = { id: 'trainingsart', label: 'Trainingsart', type: 'text' };
const examples = [
  'Ich möchte meine Padel-Trainings erfassen.',
  'Ich möchte meine Bücher sammeln und wiederfinden.',
  'Ergänze die Trainingsart.',
];

async function demoRequest(question, draft) {
  const prompt = question.toLowerCase();
  if (!draft && /bücher/.test(prompt) && /sammel|wiederfind/.test(prompt)) {
    return {
      answer: 'Eine persönliche Büchersammlung mit Kategorie, Notiz, Suche und Filter.',
      proposal: {
        brief: {
          title: 'Meine Büchersammlung',
          purpose: 'Bücher sammeln und wiederfinden.',
          plannerProfile: COLLECTION_PROFILE,
        },
        fields: [],
      },
    };
  }
  if (!draft && prompt.includes('padel')) {
    return {
      answer: 'Eine persönliche App mit Datum, Dauer und Notiz. Nach der Übernahme kannst du ein Training erfassen.',
      proposal: {
        brief: {
          title: 'Padel-Trainings',
          purpose: 'Trainings erfassen und wiederfinden',
          audience: 'Für mich',
          mode: 'app',
        },
        fields: initialFields,
      },
    };
  }
  if (draft?.mode && prompt.includes('trainingsart')) {
    return {
      answer: 'Ich ergänze das Feld «Trainingsart». Deine Einträge bleiben erhalten.',
      proposal: { brief: null, fields: [trainingField] },
    };
  }
  return { answer: 'Die lokale Demo unterstützt die Beispiele Padel und Büchersammlung. Für einen anderen Entwurf nutze das manuelle Formular unter dem Assistenten.' };
}

export function mountWizardAi({ read, load, capture, restore, revision }) {
  const root = document.querySelector('#ki-entwurf');
  const widget = root.querySelector('[data-assistant]');
  const preview = root.querySelector('[data-ai-preview]');
  const undo = root.querySelector('[data-ai-undo]');
  const status = root.querySelector('[data-ai-status]');
  const previewState = root.querySelector('[data-ai-preview-state]');
  const liveRequest = liveSettings ? createAssistantRequest(liveSettings) : null;
  let active = false;
  let previous = null;
  let appliedAt;
  let previewRevision;
  let template;

  async function buildPreview(site) {
    if (!site || site.category !== 'general') return null;
    if (!template) {
      const response = await fetch(new URL('../templates/sections/index.html', import.meta.url), {
        credentials: 'omit',
      });
      if (!response.ok) throw Error('Die Vorschauvorlage konnte nicht geladen werden.');
      template = new DOMParser().parseFromString(await response.text(), 'text/html');
    }
    const content = document.createElement('div');
    content.className = 'wk-ai-preview';
    const header = document.importNode(template.querySelector('body > header'), true);
    const main = document.importNode(template.querySelector('main'), true);
    const wrapper = document.createElement('div');
    wrapper.append(...main.children);
    content.append(header, wrapper);
    // Isolate preview entries from published apps and from other installation paths.
    await renderSections(content, site, { scope: new URL('.', location.href).pathname + ':wizard-ai' });
    return content;
  }

  function showPreview(rendered) {
    preview.replaceChildren(...(rendered ? [rendered] : []));
    previewRevision = revision();
    previewState.textContent = rendered ? 'Interaktive Vorschau entspricht der aktuellen Konfiguration.'
      : active ? 'Für diese Kategorie steht die kompakte Wizard-Vorschau bereit.' : '';
  }

  function focusPreviewOrBrief() {
    const heading = preview.querySelector('h1');
    if (!heading) {
      document.querySelector('#quick-sentence')?.focus();
      return;
    }
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    preview.scrollIntoView({ block: 'nearest' });
  }

  undo.addEventListener('click', async () => {
    if (undo.disabled || revision() !== appliedAt) {
      status.textContent = 'Der Entwurf wurde inzwischen manuell geändert.';
      return;
    }
    undo.disabled = true;
    try {
      const rendered = await buildPreview(previous.active ? previous.site : null);
      if (revision() !== appliedAt) throw Error('Der Entwurf wurde inzwischen manuell geändert.');
      restore(previous.form);
      active = previous.active;
      showPreview(rendered);
      status.textContent = 'Letzten Entwurf rückgängig gemacht.';
      focusPreviewOrBrief();
    } catch (error) {
      status.textContent = error.message;
      undo.disabled = false;
    }
  });

  mountAssistant(widget, {
    title: 'Mit KI entwerfen',
    context: 'Website-Wizard',
    mode: liveRequest ? 'OpenAI live · Eingabe wird gesendet' : 'Lokale Demo',
    examples,
    request: async question => {
      const startedAt = revision();
      const current = read();
      const draft = active || current?.mode ? current : null;
      const form = capture();
      if (liveRequest && draft && !root.querySelector('[data-ai-consent]').checked)
        throw Error('Bitte erlaube zuerst das Senden der Entwurfskonfiguration.');
      // Existing titles, descriptions and test entries are unnecessary for additive changes.
      const sharedDraft = draft ? { mode: draft.mode ?? 'website', fields: draft.plannerFields ?? [] } : null;
      const result = liveRequest ? await liveRequest(question, sharedDraft) : await demoRequest(question, draft);
      if (result.proposal) result.proposal = { change: result.proposal, current, form, draft, startedAt };
      return result;
    },
    apply: async ({ change, current, form, draft, startedAt }) => {
      await showDraft(applyWizardProposal(change, draft), current, form, startedAt);
      focusPreviewOrBrief();
    },
  });
  async function showDraft(site, current, form, startedAt) {
    if (revision() !== startedAt) throw Error('Der Entwurf wurde geändert. Bitte sende den Auftrag erneut.');
    const rendered = await buildPreview(site);
    if (revision() !== startedAt) throw Error('Der Entwurf wurde geändert. Bitte sende den Auftrag erneut.');
    previous = { site: current, form, active };
    load(site);
    active = true;
    appliedAt = revision();
    showPreview(rendered);
    undo.disabled = false;
    status.textContent = '';
  }
  const quickForm = document.querySelector('#quick-brief');
  const quickStatus = document.querySelector('#quick-status');
  quickForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = quickForm.querySelector('button');
    button.disabled = true;
    try {
      const site = makeSiteFromBrief(briefFromSentence(document.querySelector('#quick-sentence').value));
      await showDraft(site, read(), capture(), revision());
      quickStatus.textContent = 'Vorschau erstellt. Du kannst den Entwurf unten anpassen oder rückgängig machen.';
      focusPreviewOrBrief();
    } catch (error) {
      quickStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  if (liveRequest) root.querySelector('[data-ai-consent]').parentElement.hidden = false;

  return {
    markStale() {
      if (active && previewRevision !== revision())
        previewState.textContent = 'Interaktive Vorschau zeigt den letzten geprüften Stand. Wähle «Konfiguration prüfen», um sie zu aktualisieren.';
    },
    async sync(site, startedAt) {
      if (!active || previewRevision === startedAt) return;
      try {
        const rendered = await buildPreview(site);
        if (revision() === startedAt) showPreview(rendered);
      } catch {
        if (revision() === startedAt)
          previewState.textContent = 'Interaktive Vorschau konnte nicht aktualisiert werden. Der Export verwendet die geprüfte Konfiguration.';
      }
    },
  };
}
