<template>
  <NScrollbar class="h-full">
    <div class="flex flex-col gap-6">
      <SettingsSection setting-id="mlol.account" :title="t('settings.mlol.account.title')">
        <SettingsRow
          setting-id="mlol.account.status"
          :label="t('settings.mlol.account.status.label')"
          :label-description="statusDescription"
          :label-width="400"
        >
          <NFlex align="center" :size="8">
            <NTag size="small" :type="mlolStore.loggedIn ? 'success' : 'default'" :bordered="false">
              {{
                mlolStore.loggedIn
                  ? t('settings.mlol.account.status.loggedIn')
                  : t('settings.mlol.account.status.loggedOut')
              }}
            </NTag>
            <NButton
              size="small"
              secondary
              type="error"
              :disabled="!mlolStore.loggedIn"
              @click="handleLogout"
            >
              {{ t('settings.mlol.account.logout') }}
            </NButton>
          </NFlex>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection setting-id="mlol.qq-login" :title="t('settings.mlol.qqLogin.title')">
        <SettingsRow
          setting-id="mlol.qq-login.open"
          :label="t('settings.mlol.qqLogin.open.label')"
          :label-description="t('settings.mlol.qqLogin.open.description')"
          :label-width="400"
        >
          <NButton
            size="small"
            secondary
            type="primary"
            :loading="startingQqLogin"
            @click="handleStartQqLogin"
          >
            {{ t('settings.mlol.qqLogin.open.button') }}
          </NButton>
        </SettingsRow>
        <SettingsRow
          setting-id="mlol.qq-login.callback"
          :label="t('settings.mlol.qqLogin.callback.label')"
          :label-description="t('settings.mlol.qqLogin.callback.description')"
          :label-width="400"
          control-full-line
        >
          <div class="flex w-full flex-col gap-2">
            <NInput
              v-model:value="callbackUrl"
              type="textarea"
              size="small"
              :autosize="{ minRows: 2, maxRows: 4 }"
              :placeholder="t('settings.mlol.qqLogin.callback.placeholder')"
            />
            <div class="flex justify-end">
              <NButton
                size="small"
                type="primary"
                :disabled="!callbackUrl.trim()"
                :loading="completingLogin"
                @click="handleCompleteQqLogin"
              >
                {{ t('settings.mlol.qqLogin.callback.button') }}
              </NButton>
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection setting-id="mlol.cookie-login" :title="t('settings.mlol.cookieLogin.title')">
        <SettingsRow
          setting-id="mlol.cookie-login.cookie"
          :label="t('settings.mlol.cookieLogin.cookie.label')"
          :label-description="t('settings.mlol.cookieLogin.cookie.description')"
          :label-width="400"
          control-full-line
        >
          <div class="flex w-full flex-col gap-2">
            <NInput
              v-model:value="cookieInput"
              type="textarea"
              size="small"
              :autosize="{ minRows: 2, maxRows: 4 }"
              :placeholder="t('settings.mlol.cookieLogin.cookie.placeholder')"
            />
            <div class="flex justify-end">
              <NButton
                size="small"
                secondary
                type="primary"
                :disabled="!cookieInput.trim()"
                :loading="savingCookie"
                @click="handleSetCookie"
              >
                {{ t('settings.mlol.cookieLogin.cookie.button') }}
              </NButton>
            </div>
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection setting-id="mlol.display" :title="t('settings.mlol.display.title')">
        <SettingsRow
          setting-id="mlol.display.show-player-card-tag"
          :label="t('settings.mlol.display.showPlayerCardTag.label')"
          :label-description="t('settings.mlol.display.showPlayerCardTag.description')"
          :label-width="400"
        >
          <NSwitch
            size="small"
            :value="mlolStore.settings.showPlayerCardTag"
            @update:value="(value) => mlol.setShowPlayerCardTag(value)"
          />
        </SettingsRow>
        <SettingsRow
          setting-id="mlol.display.auto-lookup"
          :label="t('settings.mlol.display.autoLookup.label')"
          :label-description="t('settings.mlol.display.autoLookup.description')"
          :label-width="400"
        >
          <NSwitch
            size="small"
            :value="mlolStore.settings.autoLookup"
            @update:value="(value) => mlol.setAutoLookup(value)"
          />
        </SettingsRow>
        <SettingsRow
          setting-id="mlol.display.reload"
          :label="t('settings.mlol.display.reload.label')"
          :label-description="t('settings.mlol.display.reload.description')"
          :label-width="400"
        >
          <NButton
            size="small"
            secondary
            type="primary"
            :disabled="!mlolStore.loggedIn"
            @click="handleReload"
          >
            {{ t('settings.mlol.display.reload.button') }}
          </NButton>
        </SettingsRow>
      </SettingsSection>
    </div>
  </NScrollbar>
</template>

<script setup lang="ts">
import SettingsRow from '@renderer-shared/components/settings-navigation/SettingsRow.vue'
import SettingsSection from '@renderer-shared/components/settings-navigation/SettingsSection.vue'
import { useInstance } from '@renderer-shared/shards'
import { MlolRenderer } from '@renderer-shared/shards/mlol'
import { useMlolStore } from '@renderer-shared/shards/mlol/store'
import { useTranslation } from 'i18next-vue'
import { NButton, NFlex, NInput, NScrollbar, NSwitch, NTag, useMessage } from 'naive-ui'
import { computed, ref } from 'vue'

const { t } = useTranslation()
const message = useMessage()

const mlol = useInstance(MlolRenderer)
const mlolStore = useMlolStore()

const startingQqLogin = ref(false)
const completingLogin = ref(false)
const savingCookie = ref(false)
const callbackUrl = ref('')
const cookieInput = ref('')

const statusDescription = computed(() => {
  if (!mlolStore.loggedIn) {
    return t('settings.mlol.account.status.loggedOutDescription')
  }

  return t('settings.mlol.account.status.loggedInDescription', {
    userId: mlolStore.userId || '-'
  })
})

const showError = (error: unknown) => {
  message.error(error instanceof Error ? error.message : String(error))
}

const handleStartQqLogin = async () => {
  startingQqLogin.value = true

  try {
    await mlol.startQqLogin()
    message.success(t('settings.mlol.qqLogin.open.opened'))
  } catch (error) {
    showError(error)
  } finally {
    startingQqLogin.value = false
  }
}

const handleCompleteQqLogin = async () => {
  const url = callbackUrl.value.trim()

  if (!url) {
    return
  }

  completingLogin.value = true

  try {
    await mlol.completeQqLogin(url)
    callbackUrl.value = ''
    message.success(t('settings.mlol.qqLogin.callback.completed'))
  } catch (error) {
    showError(error)
  } finally {
    completingLogin.value = false
  }
}

const handleSetCookie = async () => {
  const cookie = cookieInput.value.trim()

  if (!cookie) {
    return
  }

  savingCookie.value = true

  try {
    await mlol.setCookie(cookie)
    cookieInput.value = ''
    message.success(t('settings.mlol.cookieLogin.cookie.saved'))
  } catch (error) {
    showError(error)
  } finally {
    savingCookie.value = false
  }
}

const handleLogout = async () => {
  try {
    await mlol.logout()
    message.success(t('settings.mlol.account.loggedOut'))
  } catch (error) {
    showError(error)
  }
}

const handleReload = async () => {
  try {
    await mlol.reload()
    message.success(t('settings.mlol.display.reload.reloaded'))
  } catch (error) {
    showError(error)
  }
}
</script>
