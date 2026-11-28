import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useAccount } from '../account/useAccount'
import { db } from '../db/db'
import {
  addStageEntry,
  createPiece,
  ensureDefaults,
  markLost,
  softDelete,
} from '../db/ops'
import { setSinkForTests } from '../telemetry/telemetry'
import { renderRoute } from '../test/renderRoute'
import { resetStartupForTests } from './shelf'

beforeEach(async () => {
  await db.delete()
  await db.open()
  await ensureDefaults()
})

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()

test('shows "2 pieces ready to bisque" when two pieces are trimmed', async () => {
  for (const name of ['A', 'B']) {
    const id = await createPiece({ name })
    await addStageEntry({ pieceId: id, stage: 'trimmed' })
  }
  await createPiece({ name: 'C' })
  renderRoute('/')
  expect(await screen.findByText('2 pieces ready to bisque')).toBeVisible()
})

test('kiln banner uses the singular for one piece and is absent for none', async () => {
  renderRoute('/')
  await screen.findByRole('heading', { name: 'My Shelf' })
  expect(screen.queryByText(/ready to bisque/)).not.toBeInTheDocument()
  const id = await createPiece({ name: 'A' })
  await addStageEntry({ pieceId: id, stage: 'trimmed' })
  expect(await screen.findByText('1 piece ready to bisque')).toBeVisible()
})

test('Lost chip is absent until a piece is lost', async () => {
  const id = await createPiece({ name: 'A' })
  renderRoute('/')
  await screen.findByText('A')
  expect(
    screen.queryByRole('button', { name: /^Lost/ }),
  ).not.toBeInTheDocument()
  await markLost(id, true)
  expect(await screen.findByRole('button', { name: /^Lost/ })).toBeVisible()
  expect(screen.queryByText('A')).not.toBeInTheDocument()
  await softDelete('pieces', id)
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: /^Lost/ }),
    ).not.toBeInTheDocument(),
  )
})

test('card shows "Untitled bowl", stage label, clay name and "Day 3"', async () => {
  const clayId = await db.clays.toCollection().first()
  const id = await createPiece({
    form: 'bowl',
    clayId: clayId?.id,
    date: daysAgo(2),
  })
  renderRoute('/')
  const title = await screen.findByText('Untitled bowl')
  const card = title.closest('article') as HTMLElement
  expect(within(card).getByText('Thrown')).toBeVisible()
  expect(within(card).getByText('White stoneware · Day 3')).toBeVisible()
  expect(
    within(card).getByRole('img', { name: 'Stage 1 of 5' }),
  ).toBeInTheDocument()
  expect(id).toBeTruthy()
})

test('glazed and fired cards show glaze and clay; fired has no advance arrow', async () => {
  await db.glazes.add({ id: 'g1', name: 'Celadon', color: '#9DBBAA' })
  const clay = await db.clays.toCollection().first()
  const id = await createPiece({ name: 'Vase', clayId: clay?.id })
  await addStageEntry({
    pieceId: id,
    stage: 'glazed',
    glazes: [{ glazeId: 'g1' }],
  })
  const fired = await createPiece({ name: 'Cup' })
  await addStageEntry({
    pieceId: fired,
    stage: 'fired',
    date: daysAgo(1),
  })
  renderRoute('/')
  expect(await screen.findByText('Celadon · White stoneware')).toBeVisible()
  expect(screen.getByText('Out of the kiln')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: /Move Cup/ }),
  ).not.toBeInTheDocument()
})

test('a piece with no entries still renders under All', async () => {
  await db.pieces.add({
    id: 'bare',
    name: 'Bare',
    createdAt: daysAgo(0),
    updatedAt: daysAgo(0),
  })
  renderRoute('/')
  expect(await screen.findByText('Bare')).toBeVisible()
})

test('chips filter the grid and show counts', async () => {
  const a = await createPiece({ name: 'Round' })
  await addStageEntry({ pieceId: a, stage: 'trimmed' })
  await createPiece({ name: 'Fresh' })
  renderRoute('/')
  await screen.findByText('Round')
  const user = userEvent.setup()
  expect(screen.getByRole('button', { name: /^All\s*2$/ })).toBeVisible()
  await user.click(screen.getByRole('button', { name: /^Thrown\s*1$/ }))
  expect(screen.queryByText('Round')).not.toBeInTheDocument()
  expect(screen.getByText('Fresh')).toBeVisible()
})

test('advance arrow navigates to /capture?pieceId=<id>', async () => {
  const id = await createPiece({ name: 'Mug' })
  const router = renderRoute('/')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('link', { name: 'Move Mug to Trimmed' }),
  )
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/capture')
    expect(router.state.location.search).toEqual({ pieceId: id })
  })
})

test('the + button goes to /capture without a pieceId, Glazes goes to /glazes', async () => {
  const router = renderRoute('/')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('link', { name: 'New piece' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/capture'))
  expect(router.state.location.search).toEqual({})
  await router.navigate({ to: '/' })
  await user.click(await screen.findByRole('link', { name: 'Glazes' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/glazes'))
})

test('tapping a card opens the piece screen', async () => {
  const id = await createPiece({ name: 'Mug', date: daysAgo(1) })
  const router = renderRoute('/')
  const user = userEvent.setup()
  await user.click(await screen.findByText('Mug'))
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/piece/${id}`),
  )
  expect(await screen.findByRole('heading', { name: 'Mug' })).toBeVisible()
  expect(screen.getByText(/^Thrown ·/)).toBeVisible()
  expect(screen.getByRole('link', { name: 'Back to shelf' })).toBeVisible()
})

test('a lost piece card has no advance link and shows "Lost"', async () => {
  const id = await createPiece({ name: 'Mug' })
  await markLost(id, true)
  renderRoute('/')
  await userEvent.click(await screen.findByRole('button', { name: /^Lost/ }))
  await screen.findByText('Mug')
  expect(screen.getByText('Lost', { selector: 'span' })).toBeVisible()
  expect(
    screen.queryByRole('link', { name: /^Move Mug/ }),
  ).not.toBeInTheDocument()
})

describe('studio name', () => {
  const label = () => screen.findByRole('button', { name: /^Edit studio name/ })
  // The label reappears with the old name the moment the field closes; the new name
  // arrives once the save lands and the live query re-reads, so wait for the text.
  const labelShows = (name: string) =>
    waitFor(async () => expect(await label()).toHaveTextContent(name))

  test('shows "Studio" until a name is set', async () => {
    renderRoute('/')
    expect(await label()).toHaveTextContent('Studio')
  })

  test('tapping the label and pressing Return saves the name', async () => {
    renderRoute('/')
    const user = userEvent.setup()
    await user.click(await label())
    const field = screen.getByRole('textbox', { name: 'Studio name' })
    expect(field).toHaveFocus()
    expect(field).toHaveValue('')
    await user.type(field, 'Penguin Foot{Enter}')
    await labelShows('Penguin Foot')
    expect((await db.settings.get('app'))?.studioName).toBe('Penguin Foot')
  })

  test('tapping elsewhere saves; the field starts with the current name', async () => {
    await db.settings.update('app', { studioName: 'Penguin Foot' })
    renderRoute('/')
    const user = userEvent.setup()
    await user.click(await label())
    const field = screen.getByRole('textbox', { name: 'Studio name' })
    expect(field).toHaveValue('Penguin Foot')
    await user.clear(field)
    await user.type(field, 'Clay Barn')
    await user.click(screen.getByRole('heading', { name: 'My Shelf' }))
    await labelShows('Clay Barn')
    expect((await db.settings.get('app'))?.studioName).toBe('Clay Barn')
  })

  test('clearing the name goes back to "Studio"', async () => {
    await db.settings.update('app', { studioName: 'Penguin Foot' })
    renderRoute('/')
    const user = userEvent.setup()
    await user.click(await label())
    await user.clear(screen.getByRole('textbox', { name: 'Studio name' }))
    await user.keyboard('{Enter}')
    await labelShows('Studio')
    const row = await db.settings.get('app')
    expect(row && 'studioName' in row).toBe(false)
  })

  test('Escape cancels without saving', async () => {
    renderRoute('/')
    const user = userEvent.setup()
    await user.click(await label())
    await user.type(
      screen.getByRole('textbox', { name: 'Studio name' }),
      'Penguin Foot{Escape}',
    )
    expect(await label()).toHaveTextContent('Studio')
    expect((await db.settings.get('app'))?.studioName).toBeUndefined()
  })

  test('a failed save shows the save-error toast', async () => {
    renderRoute('/')
    const user = userEvent.setup()
    const update = vi
      .spyOn(db.settings, 'update')
      .mockRejectedValueOnce(new Error('full'))
    try {
      await user.click(await label())
      await user.type(
        screen.getByRole('textbox', { name: 'Studio name' }),
        'Penguin Foot{Enter}',
      )
      expect(
        await screen.findByText("Couldn't save. Free up space and try again."),
      ).toBeVisible()
    } finally {
      update.mockRestore()
    }
  })
})

test('empty shelf says to tap + to add a piece', async () => {
  renderRoute('/')
  expect(
    await screen.findByText('Nothing here yet. Tap + to add a piece.'),
  ).toBeVisible()
})

test('a stage chip with no pieces says so', async () => {
  const a = await createPiece({ name: 'Round' })
  await addStageEntry({ pieceId: a, stage: 'trimmed' })
  renderRoute('/')
  await screen.findByText('Round')
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /^Thrown\s*0$/ }))
  expect(screen.getByText('No pieces at this stage.')).toBeVisible()
  expect(
    screen.queryByText('Nothing here yet. Tap + to add a piece.'),
  ).not.toBeInTheDocument()
})

test('an All shelf emptied by faded fired pieces offers to show them', async () => {
  for (const name of ['A', 'B']) {
    const id = await createPiece({ name })
    await addStageEntry({ pieceId: id, stage: 'fired', date: daysAgo(20) })
  }
  renderRoute('/')
  expect(
    await screen.findByText('Nothing in progress right now.'),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Show 2 fired pieces' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: /lost/ })).not.toBeInTheDocument()
  expect(screen.queryByText(/under their chips/)).not.toBeInTheDocument()
})

test('an undated fired piece and a lost piece each get a singular button', async () => {
  const cup = await createPiece({ name: 'Cup' })
  await addStageEntry({ pieceId: cup, stage: 'fired' })
  const bowl = await createPiece({ name: 'Bowl' })
  await markLost(bowl, true)
  renderRoute('/')
  expect(
    await screen.findByRole('button', { name: 'Show 1 fired piece' }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Show 1 lost piece' }),
  ).toBeVisible()
})

test('a lost fired piece counts only under Lost', async () => {
  const cup = await createPiece({ name: 'Cup' })
  await addStageEntry({ pieceId: cup, stage: 'fired', date: daysAgo(20) })
  await markLost(cup, true)
  renderRoute('/')
  expect(
    await screen.findByRole('button', { name: 'Show 1 lost piece' }),
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /fired/ }),
  ).not.toBeInTheDocument()
})

test('tapping a show button selects that chip', async () => {
  const bowl = await createPiece({ name: 'Bowl' })
  await markLost(bowl, true)
  renderRoute('/')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Show 1 lost piece' }),
  )
  expect(screen.getByRole('button', { name: /^Lost\s*1$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(screen.getByText('Bowl')).toBeVisible()
})

/** Records each scrollIntoView: the element's text and the scroll behavior asked for. */
function recordScrolls(): {
  scrolled: { text: string; behavior?: ScrollBehavior }[]
  restore: () => void
} {
  const scrolled: { text: string; behavior?: ScrollBehavior }[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function (
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ) {
    scrolled.push({
      text: this.textContent ?? '',
      behavior: typeof arg === 'object' ? arg.behavior : undefined,
    })
  }
  return {
    scrolled,
    restore: () => {
      Element.prototype.scrollIntoView = original
    },
  }
}

async function showOneFiredPiece() {
  const cup = await createPiece({ name: 'Cup' })
  await addStageEntry({ pieceId: cup, stage: 'fired', date: daysAgo(20) })
  renderRoute('/')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Show 1 fired piece' }),
  )
}

test('a show button brings the chip it selects into view and focuses it', async () => {
  const { scrolled, restore } = recordScrolls()
  try {
    await showOneFiredPiece()
    expect(scrolled).toEqual([{ text: 'Fired1', behavior: 'smooth' }])
    expect(screen.getByRole('button', { name: /^Fired\s*1$/ })).toHaveFocus()
  } finally {
    restore()
  }
})

test('with reduced motion the chip row jumps instead of sliding', async () => {
  const { scrolled, restore } = recordScrolls()
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  try {
    await showOneFiredPiece()
    expect(scrolled).toEqual([{ text: 'Fired1', behavior: 'auto' }])
  } finally {
    window.matchMedia = original
    restore()
  }
})

test('tapping a chip leaves the chip row where it is', async () => {
  const { scrolled, restore } = recordScrolls()
  try {
    const id = await createPiece({ name: 'Round' })
    await addStageEntry({ pieceId: id, stage: 'trimmed' })
    renderRoute('/')
    await screen.findByText('Round')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Trimmed\s*1$/ }))
    await user.click(screen.getByRole('button', { name: /^All\s*1$/ }))
    expect(scrolled).toEqual([])
  } finally {
    restore()
  }
})

test('a shelf whose only piece is deleted still says to add a piece', async () => {
  const id = await createPiece({ name: 'A' })
  await softDelete('pieces', id)
  renderRoute('/')
  expect(
    await screen.findByText('Nothing here yet. Tap + to add a piece.'),
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /^Show/ }),
  ).not.toBeInTheDocument()
})

describe('account button', () => {
  afterEach(() => {
    localStorage.clear()
    useAccount.setState({ status: 'signed-out', email: undefined })
  })

  test('the Account button sits right of the Backup button', async () => {
    renderRoute('/')
    await screen.findByRole('heading', { name: 'My Shelf' })
    const names = within(screen.getByRole('banner'))
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'))
      .filter((n) => n === 'Backup' || n?.startsWith('Account, '))
    expect(names).toEqual(['Backup', 'Account, signed out'])
  })

  test('the Account button shows the initial when signed in', async () => {
    useAccount.setState({ status: 'signed-in', email: 'carol@example.com' })
    renderRoute('/')
    const button = await screen.findByRole('button', {
      name: 'Account, signed in as carol@example.com',
    })
    expect(button).toHaveTextContent('C')
  })

  test('tapping the Account button opens the Account sheet', async () => {
    const user = userEvent.setup()
    renderRoute('/')
    await user.click(
      await screen.findByRole('button', { name: 'Account, signed out' }),
    )
    expect(screen.getByRole('dialog', { name: 'Account' })).toBeVisible()
  })
})

test('reports startup once', async () => {
  const events: Array<[string, Record<string, unknown>]> = []
  setSinkForTests({
    capture: (n, p) => events.push([n, p]),
    identify: () => {},
    reset: () => {},
    register: () => {},
    captureException: () => {},
  })
  resetStartupForTests()
  try {
    await createPiece({ name: 'A' })
    renderRoute('/')
    await screen.findByText('A')
    cleanup()
    renderRoute('/')
    await screen.findByText('A')
    const startups = events.filter(([n]) => n === 'startup')
    expect(startups).toHaveLength(1)
    expect(startups[0][1]).toMatchObject({ pieces: 1 })
  } finally {
    setSinkForTests(undefined)
  }
})

test('reports no startup when the page first loaded on another screen', async () => {
  const events: Array<[string, Record<string, unknown>]> = []
  setSinkForTests({
    capture: (n, p) => events.push([n, p]),
    identify: () => {},
    reset: () => {},
    register: () => {},
    captureException: () => {},
  })
  resetStartupForTests()
  try {
    const id = await createPiece({ name: 'A' })
    const router = renderRoute(`/piece/${id}`)
    await screen.findByText('A')
    await router.navigate({ to: '/' })
    await screen.findByRole('link', { name: 'New piece' })
    // Let the shelf's startup effect run before checking.
    await new Promise((r) => setTimeout(r, 50))
    expect(events.filter(([n]) => n === 'startup')).toHaveLength(0)
  } finally {
    setSinkForTests(undefined)
  }
})
