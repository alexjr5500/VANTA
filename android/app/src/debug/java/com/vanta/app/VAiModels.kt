package com.vanta.app

internal data class VAiModel(val id: String, val label: String, val name: String, val sha256: String, val url: String, val maxBytes: Long)
internal object VAiModels {
    val lite = VAiModel("lite", "V-Ai Lite", "SmolLM2-135M-Instruct-Q4_K_M.gguf",
        "2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d",
        "https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/c6f2d396a5faa22c9722908d47e8da81a5d8cebc/SmolLM2-135M-Instruct-Q4_K_M.gguf", 110_000_000L)
    val standard = VAiModel("standard", "V-Ai Standard", "SmolLM2-360M-Instruct-Q4_K_M.gguf",
        "16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63",
        "https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/resolve/7813ab8d8dda070dc45cb1aa5f4932cf4cb67bad/SmolLM2-360M-Instruct-Q4_K_M.gguf", 280_000_000L)
    val advanced = VAiModel("advanced", "V-Ai Advanced", "Qwen3-0.6B.Q4_K_M.gguf",
        "58d4677f65651fa165b5e9a33a05300303ae3f605b0c7a797ba86005a5a68802",
        "https://huggingface.co/QuantFactory/Qwen3-0.6B-GGUF/resolve/81496c52a327f2d003b5d6384b69a35cc59d4c01/Qwen3-0.6B.Q4_K_M.gguf", 490_000_000L)
    // Optional safety research model: never included in the Lite package.
    val guard = VAiModel("guard", "V-Ai Safety (internal)", "Qwen3Guard-Gen-0.6B.Q4_K_M.gguf",
        "a0d3385101ba362822d914ba40d9767aff634811ac99a41e4509de2d7a453b3e",
        "https://huggingface.co/QuantFactory/Qwen3Guard-Gen-0.6B-GGUF/resolve/64ecf951b91fb47a2c28c6dfaa3b32c77cdd2c3d/Qwen3Guard-Gen-0.6B.Q4_K_M.gguf", 490_000_000L)
    val all = listOf(lite, standard, advanced)
}
