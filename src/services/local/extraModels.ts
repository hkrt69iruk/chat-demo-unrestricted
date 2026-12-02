import type { ChatOptions, ModelRecord } from '@mlc-ai/web-llm'

/**
 * 额外的 WebLLM 模型：官方 prebuiltAppConfig 之外、HuggingFace 上的 MLC 构建。
 *
 * 这些是社区发布的「无审查 / Unrestricted」模型（Unrestricted 官方模型、Dolphin、
 * Huihui、abliterated / heretic 系列），官方 prebuilt 列表里没有，这里补进本地模型名单。
 *
 * 入选门槛（都在添加前实测过）：
 * 1. 仓库带 `tensor-cache.json` —— web-llm 0.2.87 只认这个新清单，旧的
 *    `ndarray-cache.json` 会在 Cache API 上抛 “Request failed”；
 * 2. 架构建和官方某个预置模型一致，可以复用它的 wasm 运行库。
 *
 * 每条只写仓库与「复用哪个官方模型的 wasm 运行库」，运行库按架构建，同架构同量化的
 * 微调模型共用，web-llm 升级换 lib 版本时也不用改这里。找不到运行库的条目自动丢弃。
 */

export type ExtraWebllmModel = {
  /** 列表里使用的 model_id（同时是缓存键） */
  model_id: string
  /** HuggingFace 仓库，WebLLM 会补 resolve/main/ */
  repo: string
  /** 复用哪个官方预置模型的 wasm 运行库（同架构同量化） */
  libFrom: string
  /** 需要覆盖的采样/上下文参数，一般留空（沿用 4096 的保守上下文） */
  overrides?: ChatOptions
}

export const EXTRA_WEBLLM_MODELS: ExtraWebllmModel[] = [
  // ---- Unrestricted 官方无审查模型（HauhauCS / Heretic 系列）----
  {
    model_id: 'Qwen3.5-2B-Uncensored-q4f16_1-MLC',
    repo: 'emb1ter/Qwen3.5-2B-Uncensored-HauhauCS-Aggressive-Safetensor-Benchmark-q4f16_1-MLC',
    libFrom: 'Qwen3.5-2B-q4f16_1-MLC',
    overrides: { context_window_size: 4096 },
  },
  {
    model_id: 'Qwen3.5-4B-Uncensored-q4f16_1-MLC',
    repo: 'emb1ter/Qwen3.5-4B-Uncensored-Aggressive-q4f16_1-MLC',
    libFrom: 'Qwen3.5-4B-q4f16_1-MLC',
    overrides: { context_window_size: 4096 },
  },
  {
    model_id: 'Qwen3.5-4B-Heretic-Uncensored-q4f16_1-MLC',
    repo: 'emb1ter/Qwen3.5-4B-Claude-4.6-OS-Auto-Variable-HERETIC-UNCENSORED-THINKING-q4f16_1-MLC',
    libFrom: 'Qwen3.5-4B-q4f16_1-MLC',
    overrides: { context_window_size: 4096 },
  },
  // ---- Huihui / abliterated / heretic 系列 ----
  {
    model_id: 'Huihui-Qwen3.5-2B-abliterated-q4f16_1-MLC',
    repo: 'RaiseRuntimeError/Huihui-Qwen3.5-2B-abliterated-q4f16_1-MLC',
    libFrom: 'Qwen3.5-2B-q4f16_1-MLC',
    overrides: { context_window_size: 4096 },
  },
  {
    model_id: 'Huihui-Qwen3.5-4B-abliterated-q4f16_1-MLC',
    repo: 'kamekichi1231/Huihui-Qwen3.5-4B-abliterated-q4f16_1-MLC',
    libFrom: 'Qwen3.5-4B-q4f16_1-MLC',
    overrides: { context_window_size: 4096 },
  },
  {
    model_id: 'DeepSeek-R1-Distill-Qwen-1.5B-abliterated-q4f16_1-MLC',
    repo: 'willopcbeta/DeepSeek-R1-Distill-Qwen-1.5B-abliterated-q4f16_1-MLC',
    libFrom: 'Qwen2-1.5B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'GPT-5-Distill-Llama-3.2-3B-Heretic-q4f16_1-MLC',
    repo: 'willopcbeta/GPT-5-Distill-llama3.2-3B-Instruct-Heretic-q4f16_1-MLC',
    libFrom: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Qwen3-0.6B-abliterated-q4f16_1-MLC',
    repo: 'Jay0628/Qwen3-0.6B-abliterated-MLC-q4f16_1',
    libFrom: 'Qwen3-0.6B-q4f16_1-MLC',
  },
  {
    model_id: 'Phi-4-mini-instruct-abliterated-q4f16_1-MLC',
    repo: 'aipster/Phi-4-mini-instruct-abliterated-q4f16_1-MLC',
    libFrom: 'Phi-4-mini-instruct-q4f16_1-MLC',
  },
  // ---- Dolphin 无审查系列 ----
  {
    model_id: 'Dolphin3.0-Qwen2.5-0.5B-q4f16_1-MLC',
    repo: 'Jay0628/Dolphin3.0-Qwen2.5-0.5B-MLC-q4f16_1',
    libFrom: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin3.0-Qwen2.5-1.5B-q4f16_1-MLC',
    repo: 'Jay0628/Dolphin3.0-Qwen2.5-1.5B-MLC-q4f16_1',
    libFrom: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin3.0-Qwen2.5-3B-q4f16_1-MLC',
    repo: 'Jay0628/Dolphin3.0-Qwen2.5-3B-MLC-q4f16_1',
    libFrom: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin3.0-Llama-3.2-1B-q4f16_1-MLC',
    repo: 'RickyRoscoe/Dolphin3.0-Llama3.2-1B-q4f16_1-MLC',
    libFrom: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin3.0-Llama-3.2-3B-q4f16_1-MLC',
    repo: 'RickyRoscoe/Dolphin3.0-Llama3.2-3B-q4f16_1-MLC',
    libFrom: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin3.0-Llama-3.1-8B-q4f16_1-MLC',
    repo: 'manuel121357/Dolphin3.0-Llama3.1-8B-q4f16_1-MLC',
    libFrom: 'Llama-3.1-8B-Instruct-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin-2.2.1-Mistral-7B-q4f32_1-MLC',
    repo: 'hrishioa/Dolphin-2.2.1-Mistral-7B-q4f32_1-MLC',
    libFrom: 'Mistral-7B-Instruct-v0.3-q4f32_1-MLC',
  },
  {
    model_id: 'Dolphin-2.6-Mistral-7B-q4f16_1-MLC',
    repo: 'Leyten/dolphin-2.6-mistral-7b-q4f16_1-MLC',
    libFrom: 'Mistral-7B-Instruct-v0.3-q4f16_1-MLC',
  },
  {
    model_id: 'Dolphin-2.9.2-Qwen2-7B-q4f16_1-MLC',
    repo: 'Leyten/dolphin-2.9.2-qwen2-7b-q4f16_1-MLC',
    libFrom: 'Qwen2-7B-Instruct-q4f16_1-MLC',
  },
  // ---- 其它无审查小模型 ----
  {
    model_id: 'SmolLM2-360M-heretic-q4f16_1-MLC',
    repo: 'Jay0628/SmolLM2-360M-heretic-MLC-q4f16_1',
    libFrom: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
  },
]

const HF_BASE = 'https://huggingface.co'

/** 把额外条目转成 web-llm 的 ModelRecord；找不到对应运行库时直接丢弃 */
export const extraModelRecords = (modelList: ModelRecord[]): ModelRecord[] =>
  EXTRA_WEBLLM_MODELS.flatMap((extra) => {
    const base = modelList.find((record) => record.model_id === extra.libFrom)
    if (!base?.model_lib) {
      return []
    }
    return [
      {
        model: `${HF_BASE}/${extra.repo}`,
        model_id: extra.model_id,
        model_lib: base.model_lib,
        vram_required_MB: base.vram_required_MB,
        low_resource_required: base.low_resource_required,
        ...(extra.overrides ? { overrides: extra.overrides } : {}),
      },
    ]
  })
