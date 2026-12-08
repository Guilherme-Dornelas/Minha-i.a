# Voz local para o módulo Jarvis

O módulo usa Piper com a voz brasileira `pt_BR-cadu-medium` quando o runtime e o modelo estão instalados. O arquivo de voz tem cerca de 63 MB e a síntese roda localmente em CPU. Sem essa configuração, a aplicação continua usando as vozes do sistema via `pyttsx3`.[1] [2] [4]

O vídeo fornecido foi usado apenas para orientar atributos gerais: voz masculina brasileira, clara, calma e de registro médio-grave. A integração não extrai áudio nem clona a pessoa do vídeo. A voz Cadu é uma voz pré-gravada independente.[8]

## Teste dos candidatos locais

Foram comparadas as 12 opções citadas: XTTS-v2, Chatterbox, Pocket TTS, ElevenLabs, Cartesia Sonic, Inworld TTS, OpenAI TTS, Kokoro-ONNX, Piper, edge-tts, RealtimeTTS e Web Audio API. A geração de áudio foi executada com os dois candidatos locais mais adequados ao objetivo: Piper e Kokoro-ONNX. As APIs de terceiros não foram chamadas; dependem de conexão e credenciais. XTTS-v2 e Chatterbox foram mantidos fora desta implementação por serem voltados a clonagem e exigirem mais recursos. Pocket TTS também ficou como alternativa, mas a licença da gravação de voz deve ser verificada antes do uso.

No Sandbox Linux ARM64, sem GPU, `piper-tts` 1.9.0 carregou o modelo em 0,60 s e gerou um áudio de 7,8 s em 0,39 s. A transcrição automática recuperou corretamente a frase de teste. O modelo Kokoro INT8 (114 MB), com o pacote de vozes (28 MB), também funcionou em CPU; carregou em 1,45 s e sintetizou uma frase de 6,6 s em 1,47 s. As duas vozes masculinas brasileiras do Kokoro testadas (`pm_alex` e `pm_santa`) foram transcritas corretamente. Esses tempos pertencem ao Sandbox ARM64 e não estimam a velocidade no computador Windows do usuário.[5] [6] [7]

Piper foi escolhido por ter o modelo de voz menor e síntese mais rápida nos testes. A instalação também foi verificada para Windows x64 com Python 3.12. Kokoro-ONNX é uma alternativa funcional, mas ocupa mais espaço com os arquivos do modelo e das vozes. `edge-tts` exige rede; RealtimeTTS é uma camada de orquestração, e Web Audio API é usada apenas para analisar a reprodução e animar a interface.

## Instalação

No Git Bash, com o ambiente `.venv` ativado:

```bash
python -m pip install -r requirements-voice.txt -r requirements-piper.txt
mkdir -p models/voices
python -m piper_tts.download_voices pt_BR-cadu-medium --download-dir models/voices
```

Os arquivos `.onnx` e `.onnx.json` ficam em `models/voices/`, ignorada pelo Git. O caminho padrão pode ser alterado por `GUILHERME_AI_PIPER_MODEL`. O Vosk continua responsável pela captura/transcrição local e usa seu próprio modelo em `models/vosk-model-small-pt-0.3`.

O runtime Piper é GPL-3.0-or-later. A documentação do projeto diferencia a licença do motor da proveniência dos modelos de voz. O cartão do Cadu descreve dados de treinamento CC0 e a origem no modelo-base `rdh`; o Piper não concede licença própria sobre os pesos. Não distribua o modelo baixado sem preservar e conferir o cartão de modelo correspondente.[3] [4]

## Referências

[1]: https://github.com/OHF-Voice/piper1-gpl "Repositório oficial do Piper"
[2]: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/API_PYTHON.md "API Python oficial do Piper"
[3]: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md "Guia oficial de licenciamento do Piper"
[4]: https://huggingface.co/rhasspy/piper-voices/blob/main/pt/pt_BR/cadu/medium/MODEL_CARD "Cartão da voz Cadu medium"
[5]: https://github.com/thewh1teagle/kokoro-onnx "Repositório e licença do wrapper Kokoro-ONNX"
[6]: https://github.com/thewh1teagle/kokoro-onnx/blob/main/examples/save.py "Exemplo oficial de síntese Kokoro-ONNX"
[7]: https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md "Vozes disponíveis no Kokoro"
[8]: https://www.youtube.com/watch?v=UUoMJL0p1Tc "Vídeo fornecido como referência de estilo vocal"
