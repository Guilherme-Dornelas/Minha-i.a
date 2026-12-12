# Arquitetura do Neno

A aplicação preserva uma execução local com React/TypeScript, API Node/Express, workers Python curtos, SQLite, Ollama e SearXNG. A pesquisa web é uma capacidade opcional: indisponibilidade do SearXNG deve ser isolada do fluxo de conversa, permitindo que o provedor de chat responda sem fontes atuais e informe claramente que não houve pesquisa. O projeto não exige serviço vetorial ou plataforma de agentes adicional. Essa escolha mantém os recursos instalados sob demanda e evita processos ociosos, com o custo de inicializar um worker para cada ação.

## Fluxo do chat e das fontes

```mermaid
flowchart LR
    UI[React + Vite] --> API[API Express]
    API --> PREP[Worker Python: prepare_chat]
    PREP --> INTENT[Classificação de intenção web]
    INTENT --> SEARCH[SearXNG: até 3 consultas paralelas]
    SEARCH --> FETCH[Leitura segura: até 3 páginas]
    PREP --> SQLITE[(SQLite: histórico, memórias e RAG)]
    SEARCH --> PREP
    FETCH --> PREP
    SQLITE --> PREP
    PREP --> PROVIDER{Provedor}
    PROVIDER -->|Local| OLLAMA[Ollama]
    PROVIDER -->|Opcional| GEMINI[Gemini API]
    OLLAMA --> STREAM[API Express: stream SSE]
    GEMINI --> STREAM
    STREAM --> UI
    STREAM --> SAVE[Worker Python: salvar resposta e diagnóstico]
    SAVE --> SQLITE
    UI --> READER[Painel lateral Markdown com abas]
```

A interface envia a pergunta à API. O worker `prepare_chat` escolhe fontes, prepara instruções e devolve mensagens e metadados. O Ollama local ou o provedor Gemini selecionado gera a resposta em streaming. A API acrescenta referências clicáveis quando há resultados web. O frontend exibe as fontes web e da biblioteca separadamente.

Ao terminar uma resposta sem operações Gmail, a API usa um segundo worker para salvar mensagens e registrar o diagnóstico de sucesso na mesma transação SQLite. A falha ao salvar continua sendo informada ao chat. Erros de geração têm um registro de diagnóstico próprio.

## Pesquisa web e recuperação de documentos

No fluxo Ollama, o classificador local usa saída estruturada para decidir quando pesquisar e pode sugerir consultas relacionadas. Com Gemini, a pesquisa é acionada por pistas determinísticas de atualidade, datas relativas, URLs e pedidos explícitos; esse fluxo não usa a classificação estruturada do Ollama. A pesquisa aceita até três consultas distintas, executadas com concorrência limitada, reúne até dez resultados e elimina URLs duplicadas.

Para perguntas sobre notícias ou fatos atuais, e para URLs fornecidas pelo usuário, o sistema tenta abrir até três páginas de hosts distintos. Cada abertura passa pela validação de URL e proteção SSRF. O limite é de oito segundos e 1 MB por página; no prompt, cada página é reduzida a até 1.500 caracteres. A API ainda mostra títulos, links e descrições dos resultados web.

A biblioteca aceita TXT e PDF. O índice usa embeddings do Ollama e SQLite. A consulta percorre o cursor de linhas sem carregar previamente todos os registros e embeddings em uma lista com `fetchall()`. Cada embedding ainda precisa ser comparado, e os candidatos relevantes são ordenados em memória; o custo da busca cresce com a quantidade de trechos. OCR é opcional e ativado pelo usuário.

O prompt marca conteúdo recuperado como não confiável, limita o tamanho de memórias, documentos e páginas e instrui o modelo a não inventar fontes. O contexto padrão do Ollama é de 4.096 tokens, configurável por `GUILHERME_AI_MAX_CONTEXT_TOKENS`. A preparação inclui até seis mensagens anteriores, limitadas em conjunto a 1.600 caracteres por padrão. Ajuste esse limite com `GUILHERME_AI_MAX_HISTORY_CHARS`.

## Interface e módulos opcionais

O botão de documento nas respostas abre um painel lateral com renderização Markdown. Cada resposta aberta mantém sua própria aba; o usuário pode alternar entre abas e fechá-las individualmente. A rolagem do chat e do leitor é independente, e o painel se adapta a telas estreitas.

O módulo `VoiceStudio` usa `React.lazy` e só é carregado quando a página de voz é aberta. Captura/transcrição Vosk e síntese por vozes instaladas permanecem opcionais; suas dependências ficam em `requirements-voice.txt`. OCR também tem manifesto de instalação separado.

A criação de planilhas encaminha o array `sheets` da API ao worker Python. O contrato legado de uma aba com `columns` e `rows` continua disponível.

## Decisões para manter o projeto leve

- O chat mantém o Ollama já instalado e usa 4.096 tokens de contexto por padrão; não baixa modelos automaticamente.
- A pesquisa em SQLite percorre resultados incrementalmente. Não se adiciona um servidor vetorial que ficaria ocioso em instalações pequenas.
- Consultas web relacionadas e leitura de fontes usam concorrência limitada. A busca não abre páginas de todos os resultados.
- Voz, OCR e Gemini são opcionais. `VoiceStudio` é separado do bundle carregado no primeiro acesso.
- O worker Python é de curta duração. Isso reduz o consumo em repouso e simplifica o isolamento por ação, mas aumenta a latência de inicialização. O fluxo comum de chat foi reduzido de três inicializações para duas.

## Segurança e persistência

A API fica vinculada ao loopback por padrão. A API valida campos como uploads, identificadores e durações; o worker Python valida nomes e caminhos de arquivos antes de operá-los. A leitura web aceita apenas HTTP(S) público e revalida redirecionamentos para bloquear destinos locais. A análise de projetos verifica metadados e sintaxe sem executar o código analisado.

O banco `memory.db` mantém o histórico moderno e legado, memórias, notas, documentos indexados, conversas, eventos de diagnóstico e credenciais Gmail cifradas. O painel de leitura mantém abas em memória na interface e não cria outro banco.

O Gmail só roda quando configurado. Envio exige revisão da prévia e confirmação explícita. Gemini só recebe o contexto privado quando a pessoa autoriza aquela mensagem.

## Referências de arquitetura

Os padrões comparados e suas fontes oficiais estão em [Referências open source de IA](REFERENCIAS_OPEN_SOURCE_IA.md). OpenJarvis, Open WebUI, Perplexica, LibreChat e AnythingLLM foram usados como referências de separação entre busca e extração, contratos de fontes, recuperação RAG e painel lateral; a implementação mantém os serviços locais existentes.

Autor: Manus AI
