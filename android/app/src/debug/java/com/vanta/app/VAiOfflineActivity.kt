package com.vanta.app

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle
import android.text.InputFilter
import android.widget.*
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Standalone internal offline workspace. No WebView, account tokens or persisted messages. */
class VAiOfflineActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val cancelled = AtomicBoolean(false)
    private val history = mutableListOf<VAiTurn>()
    private lateinit var transcript: TextView
    private lateinit var input: EditText
    private lateinit var model: Spinner
    private lateinit var send: Button
    private lateinit var scroll: ScrollView
    private var busy = false
    private var consent = false
    private var disposed = false
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24,24,24,24) }
        root.addView(TextView(this).apply { text = "V-Ai • Offline research preview"; textSize = 22f })
        root.addView(TextView(this).apply { text = "Local safety model required. No internet, no saved chat history. Experimental; answers can be wrong." })
        model = Spinner(this).apply {
            adapter = ArrayAdapter(this@VAiOfflineActivity,android.R.layout.simple_spinner_dropdown_item,VAiModels.all.map { it.label })
        }
        root.addView(model)
        transcript = TextView(this).apply { textSize = 16f; setTextIsSelectable(true) }
        scroll = ScrollView(this).apply { addView(transcript) }
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        input = EditText(this).apply { hint = "Ask V-Ai"; filters = arrayOf(InputFilter.LengthFilter(1500)); maxLines = 4; isSaveEnabled = false }
        root.addView(input)
        send = Button(this).apply { text = "Send"; isEnabled = false; setOnClickListener { submit() } }
        root.addView(send)
        root.addView(Button(this).apply { text = "New conversation"; setOnClickListener { if (!busy) { history.clear(); transcript.text = ""; input.text.clear() } } })
        root.addView(Button(this).apply { text = "Stop / close"; setOnClickListener { finish() } })
        setContentView(root)
        model.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: android.view.View?, pos: Int, id: Long) {
                history.clear(); transcript.text = ""
            }
        }
        AlertDialog.Builder(this).setTitle("Local AI research consent")
            .setMessage("This internal preview uses an experimental offline safety classifier. Messages are processed only on this device, retained only in this screen, and never sent to VANTA or any AI provider. Enable this session?")
            .setCancelable(false).setNegativeButton("Cancel") { _,_ -> finish() }
            .setPositiveButton("Enable") { _,_ -> consent = true; send.isEnabled = true }.show()
    }
    private fun submit() {
        if (busy || !consent || disposed) return
        val question = input.text.toString().trim()
        if (!VAiSafety.validText(question)) { input.error = "Enter ordinary text up to 1,500 characters."; return }
        val selected = VAiModels.all[model.selectedItemPosition]
        val context = history.takeLast(8).toMutableList()
        while (context.isNotEmpty() && context.sumOf { it.content.length } + question.length > 2400) {
            context.removeAt(0); context.removeAt(0)
        }
        val request = context + VAiTurn("user",question)
        busy = true; send.isEnabled = false; model.isEnabled = false
        input.text.clear()
        transcript.append("\nYou: $question\nV-Ai: Checking locally…\n")
        worker.execute {
            val result = runCatching { VAiGuardedConversation(applicationContext).reply(selected,request,cancelled) }
            runOnUiThread {
                if (disposed || cancelled.get() || isFinishing || isDestroyed) return@runOnUiThread
                val answer = result.getOrNull()
                if (answer != null) {
                    history.clear(); history.addAll(request); history.add(VAiTurn("assistant",answer))
                    transcript.append("$answer\n")
                } else {
                    transcript.append("Unable to provide a locally approved answer. Check the installed safety model, connection, storage or shorten your question.\n")
                }
                busy = false; send.isEnabled = consent; model.isEnabled = true
                scroll.post { scroll.fullScroll(android.view.View.FOCUS_DOWN) }
            }
        }
    }
    override fun onStop() {
        super.onStop()
        // Close the preview rather than retain a hidden active session.
        cancelled.set(true); VAiNativeEngine.cancel(); finish()
    }
    override fun onDestroy() {
        disposed = true; consent = false; cancelled.set(true); VAiNativeEngine.cancel()
        history.clear(); if (::transcript.isInitialized) transcript.text = ""
        if (::input.isInitialized) input.text.clear()
        worker.shutdownNow(); super.onDestroy()
    }
}
