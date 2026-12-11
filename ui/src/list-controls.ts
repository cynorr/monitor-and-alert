import { countBadge } from './board.js';
import { adjacentSymbol, revealSymbolRow } from './symbol-row.js';
import { $ } from './types.js';

export function listNavigation<T extends string>(label: string, tabs: { id: T; label: string; count: number }[], active: T,
        select: (id: T) => void, refresh: () => void, options: { pending: boolean; running: boolean; title: string; date: boolean }) {
    $('scan-navigation').hidden = false;
    const host = $('scan-lists');
    host.setAttribute('aria-label', label);
    const old = new Map(Array.from(host.querySelectorAll<HTMLButtonElement>('[data-list]')).map(button => [button.dataset.list, button]));
    const buttons = tabs.map(tab => {
        const button = old.get(tab.id) ?? document.createElement('button');
        button.type = 'button';
        button.dataset.list = tab.id;
        button.replaceChildren(tab.label, countBadge(tab.count));
        button.classList.toggle('active', tab.id === active);
        button.setAttribute('aria-pressed', String(tab.id === active));
        button.disabled = options.pending;
        button.onclick = () => select(tab.id);
        return button;
    });
    if (buttons.some((button, index) => host.children[index] !== button) || host.children.length !== buttons.length)
        host.replaceChildren(...buttons);
    const button = $('scan-refresh') as HTMLButtonElement;
    button.onclick = refresh;
    button.disabled = options.pending || options.running;
    button.title = options.title;
    $('scan-date').parentElement!.hidden = !options.date;
}

export function listSection(key: string, name: string, count: number, collapsed: boolean, first: string) {
    const section = document.createElement('section');
    section.dataset.section = key;
    section.dataset.firstSymbol = first;
    const heading = document.createElement('div');
    heading.className = 'group';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.dataset.toggle = key;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const arrow = document.createElement('span');
    arrow.className = 'section-arrow';
    arrow.textContent = collapsed ? '▸' : '▾';
    arrow.setAttribute('aria-hidden', 'true');
    toggle.append(arrow, name, countBadge(count));
    heading.append(toggle);
    section.append(heading);
    return { section, heading };
}

export function navigateList(event: KeyboardEvent, rows: Map<string, HTMLElement>, selected: string,
        select: (symbol: string, section?: string) => void) {
    if (event.metaKey || event.shiftKey) return;
    const { key } = event;
    const direction = key === 'ArrowDown' || key === 'PageDown' ? 1 : -1;
    let next: string | undefined, section: string | undefined;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
        next = adjacentSymbol(rows.keys(), selected, direction);
    } else if (key === 'PageUp' || key === 'PageDown') {
        const groups = Array.from($('symbols').querySelectorAll<HTMLElement>('[data-section][data-first-symbol]'))
            .filter(group => group.dataset.firstSymbol);
        const current = rows.get(selected)?.closest<HTMLElement>('[data-section]');
        const index = current ? groups.indexOf(current) : -1;
        const group = groups[index < 0 ? 0 : index + direction];
        next = group?.dataset.firstSymbol;
        section = group?.dataset.section;
    } else return;
    event.preventDefault();
    if (next) {
        select(next, section);
        revealSymbolRow(rows.get(next));
    }
}

export type Candidate = { ticker: string; name: string };

export function searchCandidate(candidate: Candidate, disabled: boolean) {
    const result = document.createElement('button');
    result.className = 'search-result';
    result.dataset.candidate = candidate.ticker;
    result.disabled = disabled;
    const name = document.createElement('strong');
    name.textContent = candidate.ticker;
    const action = document.createElement('span');
    action.textContent = 'Add';
    const company = document.createElement('span');
    company.className = 'security-name';
    company.textContent = candidate.name;
    result.append(name, action, company);
    return result;
}
