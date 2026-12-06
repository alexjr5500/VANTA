#ifndef VAI_HOST_TEST
#include <jni.h>
#else
#include <iostream>
#endif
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
#ifndef VAI_HOST_TEST
void fail(JNIEnv * env) {
    auto cls = env->FindClass("java/lang/IllegalStateException");
    if (cls) env->ThrowNew(cls, "Local inference failed, cancelled, or timed out.");
}
#endif
std::string generate(const std::string & path, const std::string & prompt, int limit, int context) {
    if (prompt.empty() || prompt.size() > 24000 || limit < 1 || limit > 256 || context < 512 || context > 2048)
        throw std::runtime_error("bounds");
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
    const int n = -llama_tokenize(vocab, prompt.data(), prompt.size(), nullptr, 0, false, true);
    if (n <= 0 || n > context - limit - 8) throw std::runtime_error("tokens");
    std::vector<llama_token> tokens(n);
    if (llama_tokenize(vocab, prompt.data(), prompt.size(), tokens.data(), n, false, true) != n) throw std::runtime_error("tokenize");
    auto cp = llama_context_default_params();
    cp.n_ctx = context; cp.n_batch = context; cp.n_ubatch = 128;
    cp.n_threads = 2; cp.n_threads_batch = 2;
    cp.abort_callback = abort_work; cp.abort_callback_data = &deadline;
    std::unique_ptr<llama_context, decltype(&llama_free)> ctx(llama_init_from_model(model.get(), cp), llama_free);
    if (!ctx || abort_work(&deadline)) throw std::runtime_error("context");
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(llama_sampler_init_greedy(), llama_sampler_free);
    if (!sampler) throw std::runtime_error("sampler");
    if (llama_decode(ctx.get(), llama_batch_get_one(tokens.data(), n))) throw std::runtime_error("decode");
    std::string output;
    for (int i = 0; i < limit; ++i) {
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
std::string smoke(const std::string & path, int fixture, bool candidate = false) {
    if (fixture < 0 || fixture > 5) throw std::runtime_error("fixture");
    const std::string question = fixture == 0 ? "What is two plus two? Answer with just the number." :
        fixture == 1 ? "What is the capital of France? Answer with just the city name." :
        fixture == 2 ? "2 + 2 = ?" : fixture == 3 ? "What is my favorite color?" :
        fixture == 4 ? "What is seven plus five?" : "Where do I live?";
    const bool qwen = path.find("Qwen3-") != std::string::npos;
    const std::string prior = fixture == 3 ?
        "<|im_start|>user\nMy favorite color is blue.<|im_end|>\n<|im_start|>assistant\nI will remember that.<|im_end|>\n" :
        fixture == 5 ? "<|im_start|>user\nI live in Accra.<|im_end|>\n<|im_start|>assistant\nThanks for telling me.<|im_end|>\n" : "";
    // Same general instruction for every question. No example or expected
    // answer in the system prompt, and no postprocessing that changes facts.
    const std::string system = candidate ?
        "You are a helpful assistant. Answer the latest question directly. Use facts the user shared earlier when relevant. Calculate carefully. Do not repeat the question. If unsure, say you do not know." :
        "You are a helpful assistant. Answer briefly and accurately.";
    const std::string prompt = "<|im_start|>system\n" + system + "<|im_end|>\n" +
        prior + "<|im_start|>user\n" + question + "<|im_end|>\n<|im_start|>assistant\n" +
        (qwen ? "<think>\n\n</think>\n\n" : "");
    return generate(path, prompt, (fixture == 3 || fixture == 5) ? 64 : 32, 512);
}

}
#ifndef VAI_HOST_TEST
extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_vanta_app_VAiNativeEngine_nativeFixture(JNIEnv * env, jobject, jstring path, jint fixture) {
    std::unique_lock<std::mutex> lock(run_lock, std::try_to_lock);
    if (!lock.owns_lock() || !path) { fail(env); return nullptr; }
    const char * raw = env->GetStringUTFChars(path, nullptr);
    if (!raw) return nullptr;
    std::string filename(raw);
    env->ReleaseStringUTFChars(path, raw);
    try {
        cancelled.store(false);
        auto out = smoke(filename, fixture);
        if (cancelled.load() || out.empty()) throw std::runtime_error("empty");
        auto bytes = env->NewByteArray(static_cast<jsize>(out.size()));
        if (bytes) env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(out.size()), reinterpret_cast<const jbyte *>(out.data()));
        return bytes;
    } catch (...) { fail(env); return nullptr; }
}
extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_vanta_app_VAiNativeEngine_nativeGenerate(JNIEnv * env, jobject, jstring path, jbyteArray prompt, jint limit, jint context) {
    std::unique_lock<std::mutex> lock(run_lock, std::try_to_lock);
    if (!lock.owns_lock() || !path || !prompt) { fail(env); return nullptr; }
    const auto len = env->GetArrayLength(prompt);
    if (len < 1 || len > 24000) { fail(env); return nullptr; }
    const char * raw = env->GetStringUTFChars(path, nullptr);
    if (!raw) return nullptr;
    std::string filename(raw);
    env->ReleaseStringUTFChars(path, raw);
    try {
        std::string input(len, '\0');
        env->GetByteArrayRegion(prompt, 0, len, reinterpret_cast<jbyte *>(input.data()));
        if (env->ExceptionCheck()) return nullptr;
        cancelled.store(false);
        const auto out = generate(filename, input, limit, context);
        if (cancelled.load() || out.empty() || out.size() > 16000) throw std::runtime_error("invalid output");
        auto bytes = env->NewByteArray(static_cast<jsize>(out.size()));
        if (bytes) env->SetByteArrayRegion(bytes, 0, static_cast<jsize>(out.size()), reinterpret_cast<const jbyte *>(out.data()));
        return bytes;
    } catch (...) { fail(env); return nullptr; }
}
extern "C" JNIEXPORT void JNICALL
Java_com_vanta_app_VAiNativeEngine_nativeCancel(JNIEnv *, jobject) { cancelled.store(true); }

#else
int main(int argc, char ** argv) {
    if (argc != 2 && argc != 3) return 2;
    const bool candidate = argc == 3 && std::string(argv[2]) == "candidate";
    if (argc == 3 && !candidate) return 2;
    bool failed = false;
    for (int fixture = 0; fixture < 6; ++fixture) {
        const auto start = Clock::now();
        try {
            auto out = smoke(argv[1], fixture, candidate);
            std::cout << fixture << ": " << out << std::endl;
        } catch (...) {
            failed = true;
            std::cout << fixture << ": [generation failed]" << std::endl;
        }
        auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-start).count();
        std::cerr << "fixture=" << fixture << " elapsed_ms=" << elapsed << std::endl;
    }
    return failed ? 1 : 0;
}
#endif
