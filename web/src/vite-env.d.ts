/// <reference types="vite/client" />

/** 构建时由 vite.config.ts 从 desktop/VERSION 注入 */
declare const __APP_VERSION__: string

/** 构建时注入的 LICENSE 全文（AGPL-3.0） */
declare const __LICENSE_TEXT__: string

/** 构建时注入的第三方声明全文 */
declare const __NOTICES_TEXT__: string
