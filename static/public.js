const state = {
  currencies: ['sat'],
  checkout: null,
  pollTimer: null,
  jar: null,
  jarId: null,
  qrApp: null
}

const client = window.createLNbitsExtensionClient({
  extensionId: 'tips'
})

const tipForm = document.querySelector('#tip-form')
const tipFormColumn = document.querySelector('#tip-form-column')
const createInvoiceButton = document.querySelector('#create-invoice-button')
const publicPage = document.querySelector('#public-page')
const methodSelector = document.querySelector('#payment-method')
const invoiceDialog = document.querySelector('#invoice-dialog')
const invoiceQrCode = document.querySelector('#invoice-qrcode')
const invoiceStatus = document.querySelector('#invoice-status')
const copyInvoiceButton = document.querySelector('#copy-invoice-button')
const confettiLayer = document.querySelector('#confetti-layer')

createInvoiceButton.addEventListener('click', async event => {
  event.preventDefault()
  if (state.checkout || createInvoiceButton.disabled) return
  setInvoiceLoading(true)
  try {
    const payload = {
      jarId: state.jarId,
      method: fieldValue(tipForm, 'method'),
      amount: Number(fieldValue(tipForm, 'amount')),
      currency: fieldValue(tipForm, 'currency') || state.jar?.currency || 'sat',
      name: fieldValue(tipForm, 'name'),
      message: fieldValue(tipForm, 'message')
    }

    const invoice = await client.createInvoice(payload)
    openInvoiceDialog(invoice)
    watchPayment(invoice)
  } catch (error) {
    showError(error)
  } finally {
    setInvoiceLoading(false)
  }
})

copyInvoiceButton.addEventListener('click', () => {
  const invoice = copyInvoiceButton.dataset.invoice || ''
  if (!invoice) return
  navigator.clipboard?.writeText(invoice).catch(error => {
    logFailure('Failed to copy invoice.', {error})
  })
})

for (const closeControl of document.querySelectorAll('[data-close-invoice]')) {
  closeControl.addEventListener('click', closeInvoiceDialog)
}

formField('amount').addEventListener('input', updatePaymentOptions)
formField('currency').addEventListener('change', updatePaymentOptions)

init().catch(showError)

async function init() {
  const context = await client.context()
  state.jarId = context.routeParams?.jarId || null
  await renderPublicPage()
}

async function fetchCurrencies(defaultCurrency = 'sat') {
  const fallback = ['sat', defaultCurrency].filter(Boolean)
  if (typeof client.listCurrencies !== 'function') {
    state.currencies = [...new Set(fallback)]
    return
  }

  try {
    const response = await client.listCurrencies()
    state.currencies = [
      ...new Set([...fallback, ...((response && response.currencies) || [])])
    ]
  } catch (error) {
    state.currencies = [...new Set(fallback)]
    logFailure('Failed to load currencies.', {error})
    client.notifyError(error).catch(notifyError => {
      logFailure('Failed to notify currency load error.', {notifyError})
    })
  }
}

async function renderPublicPage() {
  if (!state.jarId) {
    publicPage.innerHTML = '<p class="muted">No tip jar selected.</p>'
    setInvoiceFormVisible(false)
    return
  }

  const response = await client.getPublicJar(state.jarId)
  const jar = response?.jar
  if (!jar) {
    throw new Error('Tip jar not found.')
  }
  state.jar = jar
  const tips = response.tips || []
  formField('method').value =
    jar.paymentMethod === 'onchain' ? 'onchain' : 'lightning'
  methodSelector.hidden = jar.paymentMethod !== 'both'
  const jarCurrency = jar.currency || 'sat'

  if (Array.isArray(response.currencies)) {
    state.currencies = [
      ...new Set(['sat', jarCurrency, ...response.currencies])
    ]
  } else {
    await fetchCurrencies(jarCurrency)
  }
  setInvoiceFormVisible(true)
  setCurrencyOptions(jarCurrency)
  setDefaultAmount(jar)
  updatePaymentOptions()

  publicPage.innerHTML = ''
  const title = document.createElement('h2')
  title.className = 'text-h5 text-weight-bold q-mt-none q-mb-sm'
  title.textContent = `Tip ${jar.title} some sats!`

  const description = document.createElement('p')
  description.className = 'muted'
  description.textContent = jar.description || 'Send a tip.'

  publicPage.append(title, description)

  if (jar.paymentMethod !== 'lightning') {
    const hint = document.createElement('p')
    hint.textContent = `On-chain tips must exceed ${jar.onchainLimit} sats. Payment requires confirmation.`
    publicPage.append(hint)
  }
  if (jar.suggestedAmounts?.length) {
    const amounts = document.createElement('div')
    amounts.className = 'amount-row'

    for (const amount of jar.suggestedAmounts || []) {
      const chip = document.createElement('button')
      chip.type = 'button'
      chip.className = 'amount-chip'
      chip.textContent = `${amount} ${currencyLabel(jarCurrency)}`
      chip.addEventListener('click', () => {
        const amountInput = formField('amount')
        const currencySelect = formField('currency')
        if (amountInput) amountInput.value = amount
        if (currencySelect) currencySelect.value = jarCurrency
        updatePaymentOptions()
      })
      amounts.append(chip)
    }

    publicPage.append(amounts)
  }

  if (tips.length) {
    const recent = document.createElement('p')
    recent.className = 'muted'
    recent.textContent = `${tips.length} paid tip${tips.length === 1 ? '' : 's'}`
    publicPage.append(recent)
  }
}

function setDefaultAmount(jar) {
  const amountInput = formField('amount')
  if (!amountInput) {
    logFailure('Amount input is missing.')
    return
  }
  const suggestedAmounts = Array.isArray(jar?.suggestedAmounts)
    ? jar.suggestedAmounts
    : []
  const currency = jar?.currency || 'sat'
  amountInput.value =
    suggestedAmounts.length > 0
      ? suggestedAmounts[0]
      : currency === 'sat'
        ? 500
        : 5
}

function setCurrencyOptions(defaultCurrency) {
  const select = formField('currency')
  if (!select) {
    logFailure('Currency select is missing.', {defaultCurrency})
    return
  }
  select.innerHTML = ''
  for (const currency of state.currencies) {
    const option = document.createElement('option')
    option.value = currency
    option.textContent = currencyLabel(currency)
    select.append(option)
  }
  select.value = state.currencies.includes(defaultCurrency)
    ? defaultCurrency
    : 'sat'
}

function currencyLabel(currency) {
  return currency === 'sat' ? 'sats' : currency
}

function setInvoiceFormVisible(visible) {
  if (tipFormColumn) {
    tipFormColumn.hidden = !visible
    return
  }
  tipForm.hidden = !visible
}

function setInvoiceLoading(loading) {
  createInvoiceButton.setAttribute('aria-busy', loading ? 'true' : 'false')
  updatePaymentOptions()
}

function updatePaymentOptions() {
  const jar = state.jar
  if (!jar) return
  const amount = Number(formField('amount').value)
  const sats = formField('currency').value === 'sat'
  const belowLimit = sats && amount <= jar.onchainLimit
  const method = formField('method')
  if (jar.paymentMethod === 'both') {
    method.querySelector('[value="onchain"]').disabled = belowLimit
    if (belowLimit) method.value = 'lightning'
  }
  createInvoiceButton.disabled =
    createInvoiceButton.getAttribute('aria-busy') === 'true' ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    (sats && !Number.isInteger(amount)) ||
    (jar.paymentMethod === 'onchain' && belowLimit)
}

function openInvoiceDialog(invoice) {
  const chain = invoice?.method === 'onchain'
  if (!invoice?.tipId || !(chain ? invoice.address : invoice.paymentRequest)) {
    throw new Error('Invalid invoice response.')
  }
  const paymentRequest = chain ? invoice.address : invoice.paymentRequest
  const qrValue = chain
    ? `bitcoin:${invoice.address}?amount=${(invoice.amountSat / 100000000).toFixed(8)}`
    : `lightning:${paymentRequest.toUpperCase()}`
  const address = document.querySelector('#invoice-address')
  address.hidden = !chain
  address.textContent = invoice.address || ''
  document.querySelector('#invoice-dialog-title').textContent =
    `Pay ${invoice.amountSat} sats`
  copyInvoiceButton.textContent = chain ? 'Copy address' : 'Copy invoice'
  invoiceStatus.textContent = chain
    ? 'Waiting for confirmation'
    : 'Waiting for payment'
  invoiceStatus.classList.remove('text-positive')
  copyInvoiceButton.dataset.invoice = paymentRequest
  renderQrCode(qrValue)
  invoiceDialog.hidden = false
}

function closeInvoiceDialog() {
  invoiceDialog.hidden = true
  cleanupPaymentSubscription()
  if (state.qrApp) {
    state.qrApp.unmount()
    state.qrApp = null
  }
  invoiceQrCode.innerHTML = ''
  confettiLayer.innerHTML = ''
}

function renderQrCode(value) {
  if (!window.Vue || !window.QrcodeVue?.default) {
    throw new Error('QR code renderer is not available.')
  }

  if (state.qrApp) {
    state.qrApp.unmount()
  }
  invoiceQrCode.innerHTML = ''
  state.qrApp = window.Vue.createApp({
    render() {
      return window.Vue.h(window.QrcodeVue.default, {
        value,
        size: 280,
        margin: 3,
        level: 'Q',
        renderAs: 'canvas'
      })
    }
  })
  state.qrApp.mount(invoiceQrCode)
}

function watchPayment(invoice) {
  state.checkout = invoice
  const chain = invoice.method === 'onchain'
  let checking = false
  async function check() {
    if (checking || state.checkout !== invoice) return
    checking = true
    window.clearTimeout(state.pollTimer)
    try {
      const result = await client.checkTip(invoice.tipId)
      if (state.checkout !== invoice) return
      if (result.paid) {
        cleanupPaymentSubscription()
        invoiceStatus.textContent =
          state.jar.thankYouMessage || 'Payment received'
        invoiceStatus.classList.add('text-positive')
        showConfetti()
        window.setTimeout(() => {
          if (state.checkout) return
          closeInvoiceDialog()
          renderPublicPage().catch(showError)
        }, 2000)
        return
      }
      if (result.failed) {
        cleanupPaymentSubscription()
        invoiceStatus.textContent =
          'Invoice expired or failed. Close to try again.'
        return
      }
      invoiceStatus.textContent = chain
        ? 'Waiting for confirmation'
        : 'Waiting for payment'
    } catch {
      if (state.checkout !== invoice) return
      invoiceStatus.textContent = 'Payment status unavailable. Retrying…'
    } finally {
      checking = false
    }
    state.pollTimer = window.setTimeout(check, chain ? 30000 : 5000)
  }

  // Subscriptions are hints. Only an owner-bound host check can confirm the payment.
  if (!chain) {
    client
      .subscribePayment(invoice.paymentHash, check)
      .then(unsubscribe => {
        if (state.checkout === invoice) state.invoiceUnsubscribe = unsubscribe
        else unsubscribe()
      })
      .catch(() => {}) // Polling also works without a WebSocket.
  }
  state.pollTimer = window.setTimeout(check, chain ? 15000 : 2000)
}

function cleanupPaymentSubscription() {
  state.checkout = null
  window.clearTimeout(state.pollTimer)
  state.invoiceUnsubscribe?.()
  state.invoiceUnsubscribe = null
}

function showConfetti() {
  confettiLayer.innerHTML = ''
  for (let index = 1; index <= 32; index += 1) {
    const piece = document.createElement('span')
    piece.className = `confetti-piece confetti-piece-${index}`
    confettiLayer.append(piece)
  }
  window.setTimeout(() => {
    confettiLayer.innerHTML = ''
  }, 1800)
}

function fieldValue(container, name) {
  return String(container.querySelector(`[name="${name}"]`)?.value || '')
}

function formField(name) {
  return tipForm?.querySelector(`[name="${name}"]`) || null
}

function showError(error) {
  const message = error instanceof Error ? error.message : String(error)
  logFailure('Public page error.', {message, error})
  client.notifyError(message).catch(notifyError => {
    logFailure('Failed to notify public page error.', {notifyError})
  })
}

function logFailure(message, details = {}) {
  console.error('[tips public]', message, details)
}
