#include <jni.h>
#include "llama.h"
#include <atomic>
#include <chrono>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include <stdexcept>

namespace {
std::mutex run_lock;
std::once_flag init_flag;
std::atomic<bool> cancelled{false};
using Clock = std::chrono::steady_clock;
struct Deadline { Clock::time_point end; };
bool abort_work(void * opaque) {
    return cancelled.load() || Clock::now() >= static_cast<Deadline *>(opaque)->end;
}
void quiet_log(enum ggml_log_level, const char *, void *) {}
void fail(JNIEnv * env) {
    auto cls = env->FindClass("java/lang/IllegalStateException");
    if (cls) env->ThrowNew(cls, "Local inference failed, cancelled, or timed out.");
}
std::string smoke(const std::string & path) {
    std::call_once(init_flag, [] { llama_log_set(quiet_log, nullptr); llama_backend_init(); });
    Deadline deadline{Clock::now() + std::chrono::seconds(90)};
    auto mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    mp.use_mmap = true;
    mp.progress_callback = [](float, void * data) { return !abort_work(data); };
    mp.progress_callback_user_data = &deadline;
    std::unique_ptr<llama_model, decltype(&llama_model_free)> model(
        llama_model_load_from_file(path.c_str(), mp), llama_model_free);
    if (!model || abort_work(&deadline)) throw std::runtime_error("model");
    const auto * vocab = llama_model_get_vocab(model.get());
    // Fixed synthetic test only. No user prompts or WebView bridge.
    const bool qwen = path.find("Qwen3-") != std::string::npos;
    const std::string prompt = "<|im_start|>system\nYou are a helpful assistant. Answer briefly.<|im_end|>\n<|im_start|>user\nWhat is two plus two? Answer with just the number.<|im_end|>\n<|im_start|>assistant\n" + std::string(qwen ? "<think>\n\n</think>\n\n" : "");
    const int n = -llama_tokenize(vocab, prompt.data(), prompt.size(), nullptr, 0, false, true);
    if (n <= 0 || n > 256) throw std::runtime_error("tokens");
    std::vector<llama_token> tokens(n);
    if (llama_tokenize(vocab, prompt.data(), prompt.size(), tokens.data(), n, false, true) != n) throw std::runtime_error("tokenize");
    auto cp = llama_context_default_params();
    cp.n_ctx = 512; cp.n_batch = 256; cp.n_ubatch = 128;
    cp.n_threads = 2; cp.n_threads_batch = 2;
    cp.abort_callback = abort_work; cp.abort_callback_data = &deadline;
    std::unique_ptr<llama_context, decltype(&llama_free)> ctx(llama_init_from_model(model.get(), cp), llama_free);
    if (!ctx || abort_work(&deadline)) throw std::runtime_error("context");
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(llama_sampler_init_greedy(), llama_sampler_free);
    if (!sampler) throw std::runtime_error("sampler");
    if (llama_decode(ctx.get(), llama_batch_get_one(tokens.data(), n))) throw std::runtime_error("decode");
    std::string output;
    for (int i = 0; i < 32; ++i) {
        if (abort_work(&deadline)) throw std::runtime_error("cancelled");
        llama_token token = llama_sampler_sample(sampler.get(), ctx.get(), -1);
        if (llama_vocab_is_eog(vocab, token)) return output;
        char piece[512];
        int len = llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, false);
        if (len < 0 || len > static_cast<int>(sizeof(piece))) throw std::runtime_error("piece");
        output.append(piece, len);
        if (llama_decode(ctx.get(), llama_batch_get_one(&token, 1))) throw std::runtime_error("decode");
    }
    throw std::runtime_error("incomplete");
}
}
extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_vanta_app_VAiNativeEngine_nativeSmoke(JNIEnv * env, jobject, jstring path) {
    std::unique_lock<std::mutex> lock(run_lock, std::try_to_lock);
    if (!lock.owns_lock() || !path) { fail(env); return nullptr; }
    const char * raw = env->GetStringUTFChars(path, nullptr);
    if (!raw) return nullptr;
    std::string filename(raw);
    env->ReleaseStringUTFChars(path, raw);
    try {
        cancelled.store(false);
        auto out = smoke(filename);
        if (cancelled.load() || out.empty()) throw std::runtime_error("empty");
        auto bytes = env->NewByteArray(static_cast<jsize>(out.size()));
        if (bytes) env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(out.size()), reinterpret_cast<const jbyte *>(out.data()));
        return bytes;
    } catch (...) { fail(env); return nullptr; }
}
extern "C" JNIEXPORT void JNICALL
Java_com_vanta_app_VAiNativeEngine_nativeCancel(JNIEnv *, jobject) { cancelled.store(true); }
