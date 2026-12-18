const client = window.createLNbitsExtensionClient({
  extensionId: 'tips'
})

function emptyJar() {
  return {
    title: 'Support the project',
    description: 'Leave a tip and a short message.',
    paymentMethod: 'lightning',
    currency: 'sat',
    walletId: null,
    onchainWalletId: null,
    onchainLimit: 0,
    webhook: '',
    suggestedAmounts: '100,500,1000',
    thankYouMessage: 'Thanks for the tip.',
    platformSupportMode: 'none',
    platformSupportPercentage: 10,
    platformSupportLnurl: ''
  }
}

const app = Vue.createApp({
  data() {
    return {
      creating: false,
      exporting: false,
      editingTip: null,
      busyTip: null,
      form: emptyJar(),
      showJarForm: false,
      editingJarId: null,
      bitcoinRate: {
        loading: false,
        data: null,
        error: ''
      },
      jars: [],
      deletingJarId: null,
      jarsTable: {
        columns: [
          {
            name: 'delete',
            align: 'left',
            label: '',
            field: 'id',
            sortable: false
          },
          {
            name: 'title',
            align: 'left',
            label: 'Title',
            field: 'title',
            sortable: true
          },
          {
            name: 'publicUrl',
            align: 'left',
            label: 'Public Page',
            field: 'id',
            sortable: false
          },
          {
            name: 'actions',
            align: 'right',
            label: '',
            field: 'id',
            sortable: false
          },
          {
            name: 'walletName',
            align: 'left',
            label: 'Wallet',
            field: 'walletName',
            sortable: false
          },
          {
            name: 'description',
            align: 'left',
            label: 'Description',
            field: 'description',
            sortable: false
          },
          {
            name: 'currency',
            align: 'left',
            label: 'Currency',
            field: 'currency',
            sortable: false
          },
          {
            name: 'onchainWalletName',
            label: 'On-chain wallet',
            align: 'left',
            field: 'onchainWalletName'
          },
          {name: 'onchainLimit', label: 'Limit (sats)', field: 'onchainLimit'},
          {
            name: 'webhook',
            label: 'Webhook',
            field: row => (row.webhook ? 'Configured' : 'Off')
          }
        ],
        loading: false,
        pagination: {
          sortBy: 'title',
          descending: false,
          page: 1,
          rowsPerPage: 10,
          rowsNumber: 0
        },
        search: ''
      },
      selectedJar: null,
      tips: [],
      tipsTable: {
        columns: [
          {
            name: 'manage',
            label: 'Manage',
            align: 'left',
            field: 'id'
          },
          {
            name: 'paid',
            align: 'left',
            label: 'Status',
            field: 'paid',
            sortable: true
          },
          {
            name: 'amountSat',
            align: 'right',
            label: 'Amount',
            field: 'amountSat',
            sortable: true
          },
          {name: 'id', label: 'Tip ID', field: 'id'},
          {
            name: 'createdAt',
            align: 'left',
            label: 'Created',
            field: 'createdAt',
            sortable: true
          },
          {
            name: 'jarTitle',
            align: 'left',
            label: 'Jar',
            field: 'jarTitle',
            sortable: false
          },
          {
            name: 'name',
            align: 'left',
            label: 'Name',
            field: 'name',
            sortable: true
          },
          {
            name: 'message',
            align: 'left',
            label: 'Message',
            field: 'message',
            sortable: false
          },
          {
            name: 'paidAt',
            align: 'left',
            label: 'Paid at',
            field: 'paidAt',
            sortable: true
          },
          {
            name: 'method',
            label: 'Method',
            field: 'method'
          },
          {name: 'address', label: 'Address', field: 'address'},
          {name: 'webhookStatus', label: 'Webhook', field: 'webhookStatus'},
          {
            name: 'payoutStatus',
            label: 'Platform payout',
            field: 'payoutStatus'
          },
          {
            name: 'paymentHash',
            align: 'left',
            label: 'Payment hash',
            field: 'paymentHash',
            sortable: true
          }
        ],
        loading: false,
        pagination: {
          sortBy: 'createdAt',
          descending: true,
          page: 1,
          rowsPerPage: 10,
          rowsNumber: 0
        },
        search: ''
      },
      wallets: [],
      currencies: ['sat'],
      onchainWallets: [],
      onchainWalletsLoading: false
    }
  },

  watch: {
    'form.paymentMethod'(value) {
      if (value === 'onchain') {
        this.form.platformSupportMode = 'none'
      }
      if (value !== 'lightning') this.fetchOnchainWallets()
    },

    'form.currency'(value, previous) {
      if (
        previous === 'sat' &&
        value !== 'sat' &&
        this.form.suggestedAmounts === '100,500,1000'
      ) {
        this.form.suggestedAmounts = '1,5,10'
      }
      if (
        previous !== 'sat' &&
        value === 'sat' &&
        this.form.suggestedAmounts === '1,5,10'
      ) {
        this.form.suggestedAmounts = '100,500,1000'
      }
    }
  },

  computed: {
    walletOptions() {
      return this.wallets.map(wallet => ({
        label: wallet.name,
        value: wallet.id
      }))
    },

    currencyOptions() {
      return this.currencies.map(currency => ({
        label: currency === 'sat' ? 'sats' : currency,
        value: currency
      }))
    },

    onchainWalletOptions() {
      return this.onchainWallets.map(wallet => ({
        label: wallet.title,
        value: wallet.id
      }))
    },

    platformSupportOptions() {
      return [
        {
          label: 'No payment',
          value: 'none'
        },
        {
          label: 'Pay to platform',
          value: 'platform',
          disable: this.form.paymentMethod === 'onchain'
        }
      ]
    },

    platformSupportEnabled() {
      return this.form.platformSupportMode === 'platform'
    },

    canCreateJar() {
      if (this.form.paymentMethod !== 'lightning') {
        if (
          !this.onchainWalletOptions.some(
            w => w.value === this.form.onchainWalletId
          ) ||
          this.onchainWalletsLoading ||
          !Number.isSafeInteger(Number(this.form.onchainLimit)) ||
          Number(this.form.onchainLimit) < 0
        )
          return false
        if (this.form.paymentMethod === 'onchain') return true
      }
      if (!this.form.walletId) return false
      if (!this.platformSupportEnabled) return true
      const percentage = Number(this.form.platformSupportPercentage)
      return (
        Number.isInteger(percentage) &&
        percentage >= 1 &&
        percentage <= 100 &&
        !!String(this.form.platformSupportLnurl || '').trim()
      )
    }
  },

  async mounted() {
    await Promise.all([
      this.fetchCurrencies(),
      this.fetchWallets(),
      this.fetchJars(),
      this.fetchTips()
    ])
    await this.fetchBitcoinRate()
  },

  methods: {
    async fetchBitcoinRate() {
      this.bitcoinRate.loading = true
      this.bitcoinRate.error = ''
      try {
        this.bitcoinRate.data = await client.getBitcoinRate()
      } catch (error) {
        this.bitcoinRate.data = null
        this.bitcoinRate.error =
          error instanceof Error ? error.message : String(error)
        this.logFailure('Failed to load Bitcoin rate.', {error})
      } finally {
        this.bitcoinRate.loading = false
      }
    },

    async fetchWallets() {
      try {
        const response = await client.listWallets()
        this.wallets = response.wallets || []
        if (!this.form.walletId && this.wallets.length) {
          this.form.walletId = this.wallets[0].id
        }
      } catch (error) {
        this.showError(error)
      }
    },

    async fetchCurrencies() {
      try {
        const response = await client.listCurrencies()
        const currencies = response.currencies || []
        this.currencies = [...new Set(['sat', ...currencies])]
      } catch (error) {
        this.showError(error)
      }
    },

    async fetchOnchainWallets() {
      if (this.onchainWalletsLoading) return

      this.onchainWalletsLoading = true
      try {
        const response = await client.listOnchainWallets()
        this.onchainWallets = response.wallets || []
        if (!this.form.onchainWalletId && this.onchainWallets.length) {
          this.form.onchainWalletId = this.onchainWallets[0].id
        }
      } catch (error) {
        this.showError(error)
      } finally {
        this.onchainWalletsLoading = false
      }
    },

    async fetchJars(props = {}) {
      const pagination = props.pagination || this.jarsTable.pagination
      this.jarsTable.loading = true
      try {
        const response = await client.listJars({
          page: pagination.page,
          rowsPerPage: pagination.rowsPerPage,
          sortBy: pagination.sortBy,
          descending: pagination.descending === true,
          search: this.jarsTable.search || ''
        })
        this.jars = response.jars || []
        this.jarsTable.pagination = {
          ...pagination,
          rowsNumber: response.total || 0
        }
        if (
          this.selectedJar &&
          this.jars.some(jar => jar.id === this.selectedJar.id)
        ) {
          this.selectedJar = this.jars.find(
            jar => jar.id === this.selectedJar.id
          )
        }
      } catch (error) {
        this.showError(error)
      } finally {
        this.jarsTable.loading = false
      }
    },

    async createJar() {
      this.creating = true
      try {
        const payload = this.jarPayload()
        await this.requestPlatformSupportGrant(payload)
        const jar = this.editingJarId
          ? await client.updateJar(this.editingJarId, payload)
          : await client.createJar(payload)
        this.cancelEdit()
        await this.fetchJars()
        if (jar?.id) {
          await this.selectJar(jar)
        }
      } catch (error) {
        this.showError(error)
      } finally {
        this.creating = false
      }
    },

    jarPayload() {
      const wallet = this.wallets.find(
        wallet => wallet.id === this.form.walletId
      )
      const onchainWallet = this.onchainWallets.find(
        wallet => wallet.id === this.form.onchainWalletId
      )
      return {
        title: this.form.title,
        description: this.form.description,
        paymentMethod: this.form.paymentMethod,
        currency: this.form.currency,
        walletId: this.form.walletId,
        walletName: wallet?.name || this.form.walletId,
        onchainWalletId: this.form.onchainWalletId,
        onchainLimit: Number(this.form.onchainLimit),
        webhook: this.form.webhook.trim(),
        onchainWalletName: onchainWallet?.title || this.form.onchainWalletId,
        suggestedAmounts: this.form.suggestedAmounts
          .split(',')
          .map(value => Number(value.trim()))
          .filter(Boolean),
        thankYouMessage: this.form.thankYouMessage,
        platformSupportMode: this.form.platformSupportMode,
        platformSupportPercentage: Number(this.form.platformSupportPercentage),
        platformSupportLnurl: this.form.platformSupportLnurl
      }
    },

    async requestPlatformSupportGrant(payload) {
      if (
        payload.paymentMethod === 'onchain' ||
        payload.platformSupportMode !== 'platform'
      ) {
        return
      }
      await client.requestBackgroundPaymentPermission({
        walletId: payload.walletId,
        maxAmount: 10000,
        destinationPolicy: 'external_allowed'
      })
    },

    searchJars() {
      this.jarsTable.pagination.page = 1
      this.fetchJars()
    },

    confirmDeleteJar(jar) {
      Quasar.Dialog.create({
        dark: true,
        title: 'Delete tip jar?',
        message: `Delete "${jar.title}"? This removes all associated tips. Payments already sent cannot be reversed.`,
        cancel: true,
        persistent: true,
        ok: {
          label: 'Delete',
          color: 'negative',
          unelevated: true
        }
      }).onOk(() => {
        this.deleteJar(jar)
      })
    },

    async deleteJar(jar) {
      this.deletingJarId = jar.id
      try {
        let result
        do {
          result = await client.deleteJar(jar.id)
        } while (result.more)
        if (this.selectedJar?.id === jar.id) {
          this.selectedJar = null
          this.tips = []
          this.tipsTable.pagination = {
            ...this.tipsTable.pagination,
            rowsNumber: 0
          }
        }
        await this.fetchJars({pagination: this.jarsTable.pagination})
        await this.fetchTips()
      } catch (error) {
        this.showError(error)
      } finally {
        this.deletingJarId = null
      }
    },

    async selectJar(jar) {
      this.selectedJar = jar
      this.tipsTable.pagination.page = 1
      await this.fetchTips()
    },

    async editJar(jar) {
      this.showJarForm = true
      this.editingJarId = jar.id
      this.form = {
        title: jar.title || '',
        description: jar.description || '',
        paymentMethod: jar.paymentMethod || 'lightning',
        currency: jar.currency || 'sat',
        walletId: jar.walletId || null,
        onchainWalletId: jar.onchainWalletId || null,
        onchainLimit: jar.onchainLimit || 0,
        webhook: jar.webhook || '',
        suggestedAmounts: Array.isArray(jar.suggestedAmounts)
          ? jar.suggestedAmounts.join(',')
          : '',
        thankYouMessage: jar.thankYouMessage || '',
        platformSupportMode: jar.platformSupportMode || 'none',
        platformSupportPercentage: Number(jar.platformSupportPercentage || 10),
        platformSupportLnurl: jar.platformSupportLnurl || ''
      }
      if (this.form.paymentMethod !== 'lightning') {
        await this.fetchOnchainWallets()
      }
      await this.selectJar(jar)
    },

    cancelEdit() {
      this.showJarForm = false
      this.editingJarId = null
      this.form = emptyJar()
      this.form.walletId = this.wallets[0]?.id || null
    },

    async fetchTips(props = {}) {
      const pagination = props.pagination || this.tipsTable.pagination
      this.tipsTable.loading = true
      try {
        const response = await client.listTips(this.selectedJar?.id, {
          page: pagination.page,
          rowsPerPage: pagination.rowsPerPage,
          sortBy: pagination.sortBy,
          descending: pagination.descending === true,
          search: this.tipsTable.search || ''
        })
        this.tips = response.tips || []
        this.tipsTable.pagination = {
          ...pagination,
          rowsNumber: response.total || 0
        }
      } catch (error) {
        this.showError(error)
      } finally {
        this.tipsTable.loading = false
      }
    },

    async manageTip(tip, action) {
      if (this.busyTip) return
      this.busyTip = tip.id
      try {
        if (action === 'edit') {
          await client.updateTip(tip.id, {name: tip.name, message: tip.message})
          this.editingTip = null
        }
        if (action === 'delete') await client.deleteTip(tip.id)
        if (action === 'retry') await client.retryWebhook(tip.id)
        if (action === 'check') await client.checkTip(tip.id)
      } catch (error) {
        this.showError(error)
      } finally {
        this.busyTip = null
        await this.fetchTips()
      }
    },

    confirmRetry(tip) {
      Quasar.Dialog.create({
        dark: true,
        title: 'Retry webhook?',
        message:
          'A previous request may have reached the receiver. Make sure it ignores duplicate tip IDs.',
        cancel: true,
        ok: {label: 'Retry'}
      }).onOk(() => this.manageTip(tip, 'retry'))
    },

    confirmDeleteTip(tip) {
      Quasar.Dialog.create({
        dark: true,
        title: 'Delete this tip?',
        message:
          'This removes the tip and stops tracking it. It cannot reverse a payment.',
        cancel: true,
        ok: {label: 'Delete', color: 'negative'}
      }).onOk(() => this.manageTip(tip, 'delete'))
    },

    async exportTips(jars = false) {
      if (this.exporting) return
      this.exporting = true
      try {
        const jarId = this.selectedJar?.id
        const search = (jars ? this.jarsTable : this.tipsTable).search || ''
        const rows = new Map()
        let expected
        for (let page = 1; ; page++) {
          const result = jars
            ? await client.listJars({
                page,
                rowsPerPage: 100,
                search,
                sortBy: 'title'
              })
            : await client.listTips(jarId, {
                page,
                rowsPerPage: 100,
                search,
                sortBy: 'createdAt',
                descending: true
              })
          const items = jars ? result.jars : result.tips
          expected ??= result.total
          if (expected > 10000)
            throw new Error('Narrow your search to export at most 10,000 rows.')
          if (
            !Number.isInteger(expected) ||
            expected !== result.total ||
            items.length !== Math.min(100, expected - rows.size)
          ) {
            throw new Error('List changed during export. Please try again.')
          }
          for (const tip of items) {
            if (
              !tip.id ||
              (!jars && jarId && tip.jarId !== jarId) ||
              rows.has(tip.id)
            ) {
              throw new Error('Inconsistent list. Please try again.')
            }
            rows.set(tip.id, tip)
          }
          if (rows.size === expected) break
        }
        if (jars) await client.downloadJars([...rows.values()])
        else await client.downloadTips([...rows.values()])
      } catch (error) {
        this.showError(error)
      } finally {
        this.exporting = false
      }
    },

    searchTips() {
      this.tipsTable.pagination.page = 1
      this.fetchTips()
    },

    publicJarUrl(jarId) {
      return new URL(
        `/ext/tips/jars/${encodeURIComponent(jarId)}`,
        window.location.href
      ).href
    },

    async copyPublicUrl(url) {
      await navigator.clipboard.writeText(url).catch(error => {
        this.logFailure('Failed to copy public jar URL.', {url, error})
      })
    },

    showError(error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logFailure('Private page error.', {message, error})
      client.notifyError(message).catch(notifyError => {
        this.logFailure('Failed to notify private page error.', {notifyError})
      })
    },

    logFailure(message, details = {}) {
      console.error('[tips admin]', message, details)
    },

    formatTimestamp(timestamp) {
      if (!timestamp) return '-'
      const millis =
        Number(timestamp) < 1000000000000 ? timestamp * 1000 : timestamp
      return new Date(millis).toLocaleString()
    },

    formatUsd(value) {
      const amount = Number(value)
      if (!Number.isFinite(amount)) return '-'
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: amount >= 1 ? 2 : 4
      }).format(amount)
    },

    formatFiatPrice(value) {
      const amount = Number(value)
      if (!Number.isFinite(amount)) return '-'
      return new Intl.NumberFormat('en-US', {
        maximumFractionDigits: amount >= 100 ? 0 : 2
      }).format(amount)
    }
  },

  render() {
    const h = Vue.h
    const component = name => Vue.resolveComponent(name)
    const QBtn = component('q-btn')
    const QCard = component('q-card')
    const QIcon = component('q-icon')
    const QInput = component('q-input')
    const QRadio = component('q-radio')
    const QSelect = component('q-select')
    const QTable = component('q-table')
    const QTd = component('q-td')
    const QTooltip = component('q-tooltip')

    const formInput = (field, props = {}, slots = undefined) =>
      h(
        QInput,
        {
          modelValue: this.form[field],
          'onUpdate:modelValue': value => {
            this.form[field] = value
          },
          dark: true,
          filled: true,
          dense: true,
          ...props
        },
        slots
      )

    return h('main', {class: 'shell q-pa-md', 'data-theme': 'bitcoin'}, [
      this.editingTip
        ? h(
            component('q-dialog'),
            {
              modelValue: true,
              position: 'top',
              'onUpdate:modelValue': open => {
                if (!open) this.editingTip = null
              }
            },
            {
              default: () =>
                h(
                  QCard,
                  {
                    dark: true,
                    class: 'tip-editor q-pa-lg q-gutter-md'
                  },
                  {
                    default: () => [
                      h('h2', {class: 'text-h6'}, 'Edit tip'),
                      ...['name', 'message'].map(key =>
                        h(QInput, {
                          dark: true,
                          filled: true,
                          label: key === 'name' ? 'Name' : 'Message',
                          type: key === 'name' ? 'text' : 'textarea',
                          maxlength: key === 'name' ? 60 : 280,
                          modelValue: this.editingTip[key],
                          'onUpdate:modelValue': value => {
                            this.editingTip[key] = value
                          }
                        })
                      ),
                      h(QBtn, {
                        label: 'Save',
                        color: 'primary',
                        loading: !!this.busyTip,
                        onClick: () => this.manageTip(this.editingTip, 'edit')
                      }),
                      h(QBtn, {
                        label: 'Cancel',
                        flat: true,
                        onClick: () => {
                          this.editingTip = null
                        }
                      })
                    ]
                  }
                )
            }
          )
        : null,
      h(
        'header',
        {class: 'row items-center justify-between q-mb-md q-gutter-md'},
        [
          h('div', {class: 'row items-center q-gutter-sm'}, [
            h('img', {
              class: 'tips-icon',
              src: '/ext-assets/tips/assets/icon.png',
              alt: ''
            }),
            h('div', [
              h('h1', {class: 'text-h4 text-weight-bold q-my-none'}, 'Tips'),
              h(
                'p',
                {class: 'text-subtitle2 text-grey-5 q-my-none'},
                'Manage public tip jars.'
              )
            ])
          ]),
          h(QBtn, {
            label: 'New TipJar',
            color: 'primary',
            unelevated: true,
            onClick: () => {
              this.cancelEdit()
              this.showJarForm = true
            }
          })
        ]
      ),

      h('section', {class: 'row q-col-gutter-md'}, [
        h(
          component('q-dialog'),
          {
            modelValue: this.showJarForm,
            position: 'top',
            'onUpdate:modelValue': open => {
              if (!open) this.cancelEdit()
            }
          },
          {
            default: () =>
              h(
                QCard,
                {dark: true, class: 'panel q-pa-md jar-dialog'},
                {
                  default: () => [
                    h(
                      'div',
                      {class: 'row items-center justify-between q-mb-md'},
                      [
                        h(
                          'h2',
                          {class: 'text-h6 text-weight-bold q-my-none'},
                          this.editingJarId ? 'Edit Jar' : 'Create Jar'
                        ),
                        h(QBtn, {
                          flat: true,
                          dense: true,
                          label: 'Cancel',
                          onClick: this.cancelEdit
                        })
                      ]
                    ),
                    h('div', {class: 'q-gutter-y-md'}, [
                      h('div', {class: 'row q-col-gutter-md'}, [
                        h('div', {class: 'col-12 col-md-6 q-gutter-y-md'}, [
                          formInput('title', {
                            label: 'Title',
                            maxlength: 80
                          }),
                          formInput('description', {
                            label: 'Description',
                            type: 'textarea',
                            maxlength: 280
                          }),
                          formInput('webhook', {
                            label: 'Paid tip webhook (optional)',
                            hint: 'Use a public HTTPS origin approved by the administrator.',
                            type: 'url',
                            maxlength: 2048
                          }),
                          formInput('thankYouMessage', {
                            label: 'Thank you message',
                            maxlength: 160
                          })
                        ]),
                        h('div', {class: 'col-12 col-md-6 q-gutter-y-md'}, [
                          h('div', {class: 'row q-gutter-sm'}, [
                            h(QRadio, {
                              modelValue: this.form.paymentMethod,
                              'onUpdate:modelValue': value => {
                                this.form.paymentMethod = value
                              },
                              dark: true,
                              dense: true,
                              val: 'lightning',
                              label: 'Lightning'
                            }),
                            h(QRadio, {
                              modelValue: this.form.paymentMethod,
                              'onUpdate:modelValue': value => {
                                this.form.paymentMethod = value
                              },
                              dark: true,
                              dense: true,
                              val: 'onchain',
                              label: 'On-chain'
                            }),
                            h(QRadio, {
                              modelValue: this.form.paymentMethod,
                              'onUpdate:modelValue': value => {
                                this.form.paymentMethod = value
                              },
                              dark: true,
                              dense: true,
                              val: 'both',
                              label: 'Both'
                            })
                          ]),
                          this.form.paymentMethod !== 'lightning'
                            ? h(QSelect, {
                                modelValue: this.form.onchainWalletId,
                                'onUpdate:modelValue': value => {
                                  this.form.onchainWalletId = value
                                },
                                dark: true,
                                filled: true,
                                dense: true,
                                emitValue: true,
                                mapOptions: true,
                                label: 'On-chain wallet',
                                hint: this.onchainWalletOptions.length
                                  ? ''
                                  : 'Configure a mainnet receiving wallet in LNbits.',
                                options: this.onchainWalletOptions,
                                loading: this.onchainWalletsLoading,
                                disable:
                                  this.onchainWalletsLoading ||
                                  !this.onchainWalletOptions.length
                              })
                            : null,
                          this.form.paymentMethod !== 'lightning'
                            ? formInput('onchainLimit', {
                                label: 'Offer on-chain above (sats)',
                                type: 'number',
                                min: 0
                              })
                            : null,
                          this.form.paymentMethod !== 'onchain'
                            ? h(QSelect, {
                                modelValue: this.form.walletId,
                                'onUpdate:modelValue': value => {
                                  this.form.walletId = value
                                },
                                dark: true,
                                filled: true,
                                dense: true,
                                emitValue: true,
                                mapOptions: true,
                                label: 'Wallet',
                                options: this.walletOptions,
                                disable: !this.walletOptions.length
                              })
                            : null,
                          h(QSelect, {
                            modelValue: this.form.currency,
                            'onUpdate:modelValue': value => {
                              this.form.currency = value || 'sat'
                            },
                            dark: true,
                            filled: true,
                            dense: true,
                            emitValue: true,
                            mapOptions: true,
                            label: 'Currency',
                            options: this.currencyOptions
                          }),
                          formInput('suggestedAmounts', {
                            label: `Suggested amounts (${this.form.currency === 'sat' ? 'sats' : this.form.currency})`
                          }),
                          h(QSelect, {
                            modelValue: this.form.platformSupportMode,
                            'onUpdate:modelValue': value => {
                              this.form.platformSupportMode = value || 'none'
                            },
                            dark: true,
                            filled: true,
                            dense: true,
                            emitValue: true,
                            mapOptions: true,
                            label: 'Support the platform',
                            options: this.platformSupportOptions
                          }),
                          this.platformSupportEnabled
                            ? h('div', {class: 'q-gutter-md'}, [
                                formInput('platformSupportPercentage', {
                                  label: 'Platform percentage',
                                  type: 'number',
                                  min: 1,
                                  max: 100
                                }),
                                formInput('platformSupportLnurl', {
                                  label: 'Platform Lightning Address or LNURL',
                                  maxlength: 2048
                                })
                              ])
                            : null
                        ])
                      ]),
                      h(
                        QBtn,
                        {
                          unelevated: true,
                          color: 'primary',
                          class: 'full-width',
                          type: 'button',
                          disable: !this.canCreateJar,
                          loading: this.creating,
                          onClick: this.createJar
                        },
                        {
                          default: () =>
                            this.editingJarId ? 'Save Changes' : 'Create'
                        }
                      )
                    ])
                  ]
                }
              )
          }
        ),

        h('div', {class: 'col-12'}, [
          h(
            QCard,
            {dark: true, class: 'panel q-pa-md full-height'},
            {
              default: () => [
                h(
                  QTable,
                  {
                    dark: true,
                    flat: true,
                    dense: true,
                    binaryStateSort: true,
                    rowKey: 'id',
                    rows: this.jars,
                    columns: this.jarsTable.columns,
                    pagination: this.jarsTable.pagination,
                    'onUpdate:pagination': value => {
                      this.jarsTable.pagination = value
                    },
                    loading: this.jarsTable.loading,
                    onRequest: props => this.fetchJars(props),
                    onRowClick: (_event, row) => this.selectJar(row)
                  },
                  {
                    top: () =>
                      h(
                        'div',
                        {
                          class:
                            'row items-center justify-between full-width q-gutter-sm'
                        },
                        [
                          h(
                            'h2',
                            {class: 'text-h6 text-weight-bold q-my-none'},
                            'Jars'
                          ),
                          h(QBtn, {
                            flat: true,
                            dense: true,
                            label: 'Export CSV',
                            loading: this.exporting,
                            onClick: () => this.exportTips(true)
                          }),
                          h(
                            QInput,
                            {
                              modelValue: this.jarsTable.search,
                              'onUpdate:modelValue': value => {
                                this.jarsTable.search = value || ''
                                this.searchJars()
                              },
                              dark: true,
                              filled: true,
                              dense: true,
                              clearable: true,
                              debounce: 300,
                              placeholder: 'Search jars',
                              class: 'jar-search'
                            },
                            {
                              prepend: () => h(QIcon, {name: 'search'})
                            }
                          )
                        ]
                      ),

                    'body-cell-delete': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () =>
                            h(
                              QBtn,
                              {
                                flat: true,
                                dense: true,
                                round: true,
                                color: 'negative',
                                icon: 'delete',
                                loading: this.deletingJarId === props.row.id,
                                onClick: event => {
                                  event.stopPropagation()
                                  this.confirmDeleteJar(props.row)
                                }
                              },
                              {
                                default: () => [
                                  h(
                                    QTooltip,
                                    {},
                                    {
                                      default: () => 'Delete jar'
                                    }
                                  )
                                ]
                              }
                            )
                        }
                      ),

                    'body-cell-publicUrl': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () =>
                            h(QInput, {
                              dark: true,
                              dense: true,
                              borderless: true,
                              readonly: true,
                              modelValue: this.publicJarUrl(props.row.id),
                              inputClass: 'text-caption'
                            })
                        }
                      ),

                    'body-cell-actions': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () =>
                            h('div', {class: 'row justify-end no-wrap'}, [
                              h(
                                QBtn,
                                {
                                  flat: true,
                                  dense: true,
                                  round: true,
                                  icon: 'edit',
                                  onClick: event => {
                                    event.stopPropagation()
                                    this.editJar(props.row)
                                  }
                                },
                                {
                                  default: () => [
                                    h(
                                      QTooltip,
                                      {},
                                      {
                                        default: () => 'Edit jar'
                                      }
                                    )
                                  ]
                                }
                              ),
                              h(QBtn, {
                                flat: true,
                                dense: true,
                                round: true,
                                icon: 'open_in_new',
                                title: 'Open public jar',
                                onClick: event => {
                                  event.stopPropagation()
                                  client
                                    .openNewTab(this.publicJarUrl(props.row.id))
                                    .catch(this.showError)
                                }
                              }),
                              h(
                                QBtn,
                                {
                                  flat: true,
                                  dense: true,
                                  round: true,
                                  icon: 'content_copy',
                                  onClick: event => {
                                    event.stopPropagation()
                                    this.copyPublicUrl(
                                      this.publicJarUrl(props.row.id)
                                    )
                                  }
                                },
                                {
                                  default: () => [
                                    h(
                                      QTooltip,
                                      {},
                                      {
                                        default: () => 'Copy public link'
                                      }
                                    )
                                  ]
                                }
                              )
                            ])
                        }
                      )
                  }
                )
              ]
            }
          )
        ]),

        h('div', {class: 'col-12'}, [
          h(
            QCard,
            {dark: true, class: 'panel q-pa-md full-height'},
            {
              default: () => [
                h(
                  QTable,
                  {
                    dark: true,
                    flat: true,
                    dense: true,
                    binaryStateSort: true,
                    rowKey: 'id',
                    rows: this.tips,
                    columns: this.tipsTable.columns,
                    pagination: this.tipsTable.pagination,
                    'onUpdate:pagination': value => {
                      this.tipsTable.pagination = value
                    },
                    loading: this.tipsTable.loading,
                    onRequest: props => this.fetchTips(props)
                  },
                  {
                    top: () =>
                      h(
                        'div',
                        {
                          class:
                            'row items-center justify-between full-width q-gutter-sm'
                        },
                        [
                          h('div', [
                            h(
                              'h2',
                              {class: 'text-h6 text-weight-bold q-my-none'},
                              'Tips'
                            ),
                            h(
                              'p',
                              {class: 'text-caption text-grey-5 q-my-none'},
                              this.selectedJar
                                ? `Selected jar: ${this.selectedJar.title}`
                                : 'All jars'
                            ),
                            this.selectedJar
                              ? h(QBtn, {
                                  dense: true,
                                  flat: true,
                                  label: 'Show all jars',
                                  onClick: () => this.selectJar(null)
                                })
                              : null
                          ]),
                          h('div', {class: 'row items-center q-gutter-sm'}, [
                            h(
                              QInput,
                              {
                                modelValue: this.tipsTable.search,
                                'onUpdate:modelValue': value => {
                                  this.tipsTable.search = value || ''
                                  this.searchTips()
                                },
                                dark: true,
                                filled: true,
                                dense: true,
                                clearable: true,
                                debounce: 300,
                                placeholder: 'Search tips',
                                class: 'jar-search'
                              },
                              {
                                prepend: () => h(QIcon, {name: 'search'})
                              }
                            ),
                            h(QBtn, {
                              flat: true,
                              dense: true,
                              label: 'Export CSV',
                              disable: this.tipsTable.loading,
                              loading: this.exporting,
                              onClick: () => this.exportTips()
                            }),
                            h(QBtn, {
                              flat: true,
                              dense: true,
                              label: 'Refresh',
                              loading: this.tipsTable.loading,
                              onClick: () => this.fetchTips()
                            })
                          ])
                        ]
                      ),

                    'body-cell-manage': ({row}) =>
                      h(
                        QTd,
                        {},
                        {
                          default: () => {
                            const button = (icon, label, onClick) =>
                              h(QBtn, {
                                flat: true,
                                dense: true,
                                icon,
                                title: label,
                                'aria-label': label,
                                disable: !!this.busyTip,
                                onClick
                              })
                            return [
                              button('edit', 'Edit name and message', () => {
                                this.editingTip = {...row}
                              }),
                              button('delete', 'Delete tip', () =>
                                this.confirmDeleteTip(row)
                              ),
                              !row.paid && (row.paymentHash || row.address)
                                ? button('refresh', 'Check payment', () =>
                                    this.manageTip(row, 'check')
                                  )
                                : null,
                              row.paid &&
                              row.webhookStatus &&
                              !['disabled', 'delivered', 'queued'].includes(
                                row.webhookStatus
                              )
                                ? button('replay', 'Retry webhook', () =>
                                    this.confirmRetry(row)
                                  )
                                : null
                            ]
                          }
                        }
                      ),
                    'body-cell-createdAt': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () =>
                            this.formatTimestamp(props.row.createdAt)
                        }
                      ),

                    'body-cell-amountSat': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () => `${props.row.amountSat} sats`
                        }
                      ),

                    'body-cell-paid': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () => (props.row.paid ? 'Paid' : 'Pending')
                        }
                      ),

                    'body-cell-paidAt': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () => this.formatTimestamp(props.row.paidAt)
                        }
                      ),

                    'body-cell-paymentHash': props =>
                      h(
                        QTd,
                        {props},
                        {
                          default: () =>
                            h(
                              'span',
                              {class: 'text-caption'},
                              props.row.paymentHash
                            )
                        }
                      )
                  }
                )
              ]
            }
          )
        ]),

        h('div', {class: 'col-12'}, [
          h(
            QCard,
            {dark: true, class: 'panel q-pa-md full-height'},
            {
              default: () => [
                h('div', {class: 'row items-center justify-between q-mb-sm'}, [
                  h(
                    'h2',
                    {class: 'text-h6 text-weight-bold q-my-none'},
                    'Bitcoin Rate'
                  ),
                  h(
                    QBtn,
                    {
                      flat: true,
                      dense: true,
                      icon: 'refresh',
                      loading: this.bitcoinRate.loading,
                      onClick: this.fetchBitcoinRate
                    },
                    {
                      default: () => [
                        h(
                          QTooltip,
                          {},
                          {
                            default: () => 'Refresh rate'
                          }
                        )
                      ]
                    }
                  )
                ]),
                this.bitcoinRate.data
                  ? h('div', [
                      h('div', {class: 'row q-col-gutter-md'}, [
                        h('div', {class: 'col-12 col-sm-4'}, [
                          h(
                            'div',
                            {class: 'text-caption text-grey-5'},
                            'Source'
                          ),
                          h(
                            'div',
                            {class: 'text-subtitle1 text-weight-medium'},
                            this.bitcoinRate.data.source || 'External rate'
                          )
                        ]),
                        h('div', {class: 'col-12 col-sm-4'}, [
                          h(
                            'div',
                            {class: 'text-caption text-grey-5'},
                            'BTC/USD'
                          ),
                          h(
                            'div',
                            {class: 'text-subtitle1 text-weight-medium'},
                            this.formatUsd(this.bitcoinRate.data.btcUsd)
                          )
                        ]),
                        h('div', {class: 'col-12 col-sm-4'}, [
                          h(
                            'div',
                            {class: 'text-caption text-grey-5'},
                            '1,000 sats'
                          ),
                          h(
                            'div',
                            {class: 'text-subtitle1 text-weight-medium'},
                            this.formatUsd(
                              this.bitcoinRate.data.sampleAmountUsd
                            )
                          )
                        ])
                      ]),
                      h('div', {class: 'bitcoin-external-rates'}, [
                        h(
                          'div',
                          {class: 'text-caption text-grey-5 q-mb-sm'},
                          this.bitcoinRate.data.externalRateSource ||
                            'External rates'
                        ),
                        Array.isArray(this.bitcoinRate.data.externalRates) &&
                        this.bitcoinRate.data.externalRates.length
                          ? h(
                              'div',
                              {class: 'row q-col-gutter-sm'},
                              this.bitcoinRate.data.externalRates.map(rate =>
                                h(
                                  'div',
                                  {
                                    key: rate.currency,
                                    class: 'col-6 col-sm-4 col-md-3'
                                  },
                                  [
                                    h(
                                      'div',
                                      {
                                        class: 'external-rate-line'
                                      },
                                      [
                                        h(
                                          'span',
                                          {class: 'text-subtitle1'},
                                          rate.flag || ''
                                        ),
                                        h(
                                          'span',
                                          {
                                            class:
                                              'text-caption text-grey-5 text-weight-medium'
                                          },
                                          rate.currency
                                        ),
                                        h(
                                          'span',
                                          {
                                            class:
                                              'text-subtitle2 text-weight-medium'
                                          },
                                          this.formatFiatPrice(rate.price)
                                        )
                                      ]
                                    )
                                  ]
                                )
                              )
                            )
                          : h(
                              'p',
                              {class: 'muted q-my-none'},
                              this.bitcoinRate.data.externalRateError ||
                                'External rate unavailable.'
                            )
                      ])
                    ])
                  : h(
                      'p',
                      {class: 'muted q-my-none'},
                      this.bitcoinRate.error || 'Rate unavailable.'
                    )
              ]
            }
          )
        ])
      ])
    ])
  }
})

app.use(Quasar)
app.mount('#tips-admin-app')
