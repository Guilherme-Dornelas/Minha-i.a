# Inventário técnico da Guilherme AI

## Componentes

- `frontend/`: React 18, TypeScript e Vite; interface do chat, leitor de documentos, biblioteca, ferramentas, voz e configurações.
- `backend/`: API Express 5 com TypeScript/Node; valida entradas, encaminha solicitações, faz streaming e chama o worker Python.
- `guilherme_ai/`: núcleo Python; assistente, pesquisa web, documentos, banco SQLite, ferramentas, voz e análise de planilhas/projetos.
- `memory.db`: banco SQLite local compartilhado pelos fluxos legados e modernos.
- `biblioteca/`: arquivos TXT/PDF disponíveis para indexação local.
- Ollama: provedor local de chat e embeddings. SearXNG: serviço local de descoberta web.
- `app.py` e `web_app.py`: interfaces legadas por terminal e Streamlit.

## Módulos Python

| Módulo | Responsabilidade |
|---|---|
| `assistant.py` | Classificação da intenção web, busca de resultados, abertura seletiva de páginas, prompt e chat legado. |
| `tools.py` | Calculadora segura, pesquisa SearXNG, extração HTTP(S) com proteção SSRF e registro de ferramentas do agente. |
| `web_worker.py` | Bridge JSON do backend Node para ações do pacote Python, incluindo chat, histórico, memória, Gmail, documentos e planilhas. |
| `database.py` | Conexão, migrações, persistência do histórico, limites de contexto, memória e dados de agentes. |
| `documents.py` | Leitura TXT/PDF, OCR opcional, indexação por embeddings e busca por similaridade. |
| `analysis.py` | Análise e criação de planilhas; inspeção estática de projetos sem executar o código analisado. |
| `gmail.py` | Classificação de intenção, análise de mensagens e preparação de rascunhos. |
| `voice.py` | Captura/transcrição Vosk, síntese Piper PT-BR opcional e fallback pyttsx3; dependências específicas são importadas na chamada. |
| `time_context.py` | Data/hora e interpretação de datas relativas no fuso America/Sao_Paulo. |

## Recursos da interface

- Chat em streaming com histórico por conversa, provedor Ollama local ou Gemini opcional.
- Pesquisa web automática no SearXNG com consultas relacionadas paralelas, deduplicação e links para fontes.
- Busca semântica opcional na biblioteca com fontes e similaridade.
- Leitor lateral Markdown que abre respostas em abas, alterna entre documentos e fecha abas separadamente.
- Importação e indexação TXT/PDF, OCR opcional, memórias, notas, e-mail Gmail e utilitários.
- Criação de planilhas XLSX com várias abas; o endpoint envia `sheets` ao worker e preserva o contrato legado `columns`/`rows`.
- Módulo de voz separado, com `VoiceStudio` carregado sob demanda; o visualizador analisa a saída do `<audio>` via `AudioContext`/`AnalyserNode`, mantendo a animação CSS como fallback.
- Modo Agente com limites de etapas, duração e ferramentas, além de permissões e confirmações para operações sensíveis.

## Pesquisa, contexto e uso de recursos

O SearXNG local é consultado quando o classificador estruturado ou sinais explícitos identificam necessidade de informação atual. Até três consultas distintas podem rodar em paralelo. Os resultados são deduplicados e limitados a dez. Para notícias, fatos atuais e URLs enviadas na pergunta, são abertas até três páginas de hosts diferentes. Busca e leitura têm timeout de oito segundos; a extração limita páginas a 1 MB e 12.000 caracteres antes de selecionar evidências para o modelo.

O contexto do Ollama é de 4.096 tokens por padrão e pode ser ajustado por `GUILHERME_AI_MAX_CONTEXT_TOKENS`. A classificação usa 2.048 tokens por padrão e pode ser ajustada por `GUILHERME_AI_MAX_CLASSIFIER_CONTEXT_TOKENS`. A aplicação inclui até seis mensagens anteriores, limitadas a 1.600 caracteres no total por padrão (`GUILHERME_AI_MAX_HISTORY_CHARS`). O prompt também aplica limites separados a memórias, trechos documentais, resultados web e páginas abertas.

A busca da biblioteca percorre as linhas SQLite incrementalmente e calcula similaridade por embedding. Ela não mantém um índice vetorial externo. O tempo de consulta continua crescendo com a quantidade de trechos, e os candidatos relevantes são ordenados em memória.

O worker Python usa processos curtos por ação para não manter serviço ocioso. Uma resposta de chat sem Gmail usa uma chamada para preparação e outra para salvar resposta e diagnóstico de sucesso. Fluxos com Gmail podem iniciar workers adicionais. Voz, OCR e Gemini continuam opcionais.

## Persistência e segurança

O SQLite conserva histórico legado e moderno, conversas, mensagens, memórias, notas, documentos/chunks, diagnóstico e dados de agente. Credenciais Gmail são cifradas no banco local; a interface não recebe segredos do backend.

A API vincula-se ao loopback por padrão. Uploads, tipos, nomes de arquivo e identificadores são validados. A leitura web limita-se a HTTP(S) público e revalida os redirecionamentos para bloquear destinos locais. Análise de projetos não executa código. Envio Gmail exige revisão e confirmação explícita. Gemini só recebe contexto privado quando autorizado na mensagem.

## Limites conhecidos

- A qualidade das respostas depende do modelo escolhido e, no caminho local, do modelo Ollama instalado e do hardware disponível.
- A busca web depende do SearXNG estar ativo e configurado com JSON; resultados e extrações podem estar incompletos.
- Busca RAG calcula similaridade de cada trecho. O cursor incremental reduz a materialização inicial, mas não muda a complexidade linear da busca.
- O leitor lateral abre respostas do chat; não é um editor persistente de arquivos.
- A análise estática de projetos não substitui uma revisão completa de código.
- Gemini, OAuth Gmail, captura de áudio e síntese dependem de configuração local e não são cobertos integralmente por testes automatizados.

## Testes

```bash
python -m unittest discover -s tests -v
npm test
npm run build
```

Consulte [a arquitetura da aplicação](ARQUITETURA_NENO.md), o [README](../README.md) e as [referências open source usadas](REFERENCIAS_OPEN_SOURCE_IA.md).
