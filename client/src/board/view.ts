// DOM for the big-screen scoreboard. All player text goes in with textContent (never innerHTML).

import QRCode from 'qrcode';
import type { BoardEntry, Tier } from '@allnighter/shared';
import { displayUrl, formatScore, newTopEntries, resolveJoinUrl, type BoardData } from './logic';

const TOP_ROWS = 10;
const TIER_LABEL: Record<Tier, string> = { sticker: 'STICKER', badge: 'BADGE', plush: 'PLUSH' };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export class BoardView {
  private readonly title = el('h1', 'board-title');
  private readonly status = el('div', 'board-status', 'OFFLINE - RECONNECTING...');
  private readonly leaderName = el('div', 'leader-name', '---');
  private readonly leaderScore = el('div', 'leader-score', 'Be the first!');
  private readonly leaderCard = el('section', 'leader-card');
  private readonly rows = el('tbody');
  private readonly players = el('div', 'stat-value', '0');
  private readonly runs = el('div', 'stat-value', '0');
  private readonly qr = el('div', 'qr');
  private readonly link = el('div', 'join-link');

  private previousTop: BoardEntry[] | null = null;
  private previousLeaderId: string | undefined;
  private shownJoinUrl = '';

  constructor(root: HTMLElement) {
    root.replaceChildren(this.layout());
    this.setOnline(false);
  }

  private layout(): HTMLElement {
    const board = el('div', 'board');

    this.leaderCard.append(
      el('div', 'leader-label', "TONIGHT'S TOP ALL-NIGHTER"),
      this.leaderName,
      this.leaderScore,
    );

    const table = el('table', 'top-table');
    const head = el('tr');
    for (const label of ['#', 'NAME', 'FLOORS', 'SCORE']) head.append(el('th', '', label));
    const thead = el('thead');
    thead.append(head);
    table.append(thead, this.rows);

    const main = el('section', 'board-main');
    main.append(this.title, this.leaderCard, el('h2', 'section-title', 'TOP 10'), table);

    const side = el('aside', 'board-side');
    side.append(
      el('div', 'scan-label', 'SCAN TO PLAY'),
      this.qr,
      this.link,
      this.stat('PLAYERS TODAY', this.players),
      this.stat('RUNS', this.runs),
    );

    board.append(main, side, this.status);
    return board;
  }

  private stat(label: string, value: HTMLElement): HTMLElement {
    const box = el('div', 'stat');
    box.append(value, el('div', 'stat-label', label));
    return box;
  }

  setOnline(online: boolean): void {
    this.status.hidden = online;
  }

  render(snapshot: BoardData): void {
    this.title.textContent = snapshot.eventName.toUpperCase();
    document.title = `${snapshot.eventName} Scoreboard`;
    this.renderLeader(snapshot.top[0]);
    this.renderTop(snapshot.top);
    this.players.textContent = String(snapshot.totalPlayers ?? snapshot.totalRuns);
    this.runs.textContent = String(snapshot.totalRuns);
    void this.renderJoin(resolveJoinUrl(snapshot.joinUrl, location.origin));
  }

  private renderLeader(leader: BoardEntry | undefined): void {
    this.leaderName.textContent = leader ? leader.nickname : '---';
    this.leaderScore.textContent = leader ? `${formatScore(leader.score)} PTS` : 'Be the first!';
    if (leader && this.previousLeaderId !== undefined && leader.runId !== this.previousLeaderId) {
      replayAnimation(this.leaderCard, 'is-new');
    }
    this.previousLeaderId = leader?.runId ?? '';
  }

  private renderTop(top: BoardEntry[]): void {
    const fresh = newTopEntries(this.previousTop, top);
    this.previousTop = top;
    const rows: HTMLElement[] = [];
    for (let i = 0; i < TOP_ROWS; i++) {
      const entry = top[i];
      rows.push(entry ? this.row(i + 1, entry, fresh.has(entry.runId)) : this.emptyRow(i + 1));
    }
    this.rows.replaceChildren(...rows);
  }

  private row(rank: number, entry: BoardEntry, isNew: boolean): HTMLElement {
    const tr = el('tr', isNew ? 'is-new' : '');
    const name = el('td', 'name', entry.nickname);
    if (entry.tier) name.append(el('span', `tier tier-${entry.tier}`, TIER_LABEL[entry.tier]));
    tr.append(
      el('td', 'rank', String(rank)),
      name,
      el('td', 'num', String(entry.floors)),
      el('td', 'num score', formatScore(entry.score)),
    );
    return tr;
  }

  private emptyRow(rank: number): HTMLElement {
    const tr = el('tr', 'empty');
    tr.append(el('td', 'rank', String(rank)), el('td', 'name', '...'), el('td'), el('td'));
    return tr;
  }

  /** Draws the QR code only when the link actually changed. */
  private async renderJoin(url: string): Promise<void> {
    if (url === this.shownJoinUrl) return;
    this.shownJoinUrl = url;
    this.link.textContent = displayUrl(url);
    try {
      const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      if (url === this.shownJoinUrl) this.qr.innerHTML = svg; // svg comes from the qrcode library
    } catch {
      this.qr.textContent = 'QR unavailable';
    }
  }
}

/** Restarts a CSS animation even if the class is already there. */
function replayAnimation(node: HTMLElement, className: string): void {
  node.classList.remove(className);
  void node.offsetWidth; // force reflow
  node.classList.add(className);
}
