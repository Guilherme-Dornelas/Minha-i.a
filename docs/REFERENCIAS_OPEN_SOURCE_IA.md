# Padrões de arquitetura em projetos open source de IA

Os projetos consultados apoiam uma arquitetura local modular: manter interface, API, inferência, busca e recuperação de documentos separados por contratos simples. As melhorias transferíveis são limitar trabalho/contexto no fluxo padrão e tornar fontes e artefatos visíveis na interface; importar plataformas inteiras acrescentaria serviços que o projeto não precisa. [1] [4] [8]

## OpenJarvis

OpenJarvis separa catálogo de modelos, runtime de inferência, agentes, memória e aprendizado. Seus contratos de engine cobrem geração, streaming, listagem de modelos e health; o framework também documenta execução local e memória padrão em SQLite/FTS5. [1] [2]

O fluxo Deep Research combina trechos de documentos locais com pesquisa web e referências às fontes. Para Guilherme AI, o padrão útil é guardar origem e metadados dos trechos até a resposta, sem tornar um framework multi-engine ou serviços de memória externos obrigatórios. [2] [3]

## Open WebUI

A documentação separa descoberta web da extração das páginas, configurando mecanismo de busca e loader de forma independente. O recurso de busca também pode seguir links, e os resultados podem ser salvos numa base de conhecimento. [4]

Open WebUI oferece Notes editáveis e bases de conhecimento navegáveis; documentos podem ser abertos em abas junto ao chat. Para tarefas curtas, Pyodide executa código no navegador; a execução em contêiner é separada e opcional. [5] [6] [7]

## Perplexica

A documentação da tag 1.10.0 descreve SearXNG para descoberta, modos de foco da consulta e uma resposta da API que separa texto final de fontes com título, URL e trecho. O padrão útil é padronizar esse contrato na API local e deixar a interface renderizar citações clicáveis. [8] [9]

A versão 1.10.0 também registra uploads de arquivos e build standalone. As fontes consultadas descrevem pesquisa sobre arquivos, mas não uma interface de edição de documentos em abas. [8] [10]

## LibreChat

LibreChat descreve pesquisa web como etapas separadas de busca, extração e reranqueamento opcional. A interface mostra progresso, consulta e citações ligadas às páginas de origem. [11]

Artifacts abre conteúdo gerado num painel lateral com prévia e editor. O RAG permite enviar texto integral de documentos curtos ou recuperar trechos para arquivos longos. A execução de código é um serviço separado, sem estado por padrão, com persistência opcional e limites de recursos. [12] [13] [14]

## AnythingLLM

AnythingLLM distingue anexar documentos para uso no contexto de uma conversa e indexá-los por RAG para reutilização; quantidade de trechos e reranking podem ser ajustados. A documentação também permite ativar ferramentas de agente por configuração ou conversa. [15] [16]

A documentação identifica a inferência local como a principal origem de requisitos de recursos e o reranking como uma opção com custo adicional. Para Guilherme AI, isso favorece manter o chat local simples e reservar processamento extra para pedidos que realmente precisem dele. [17]

## Decisões aplicadas ao Guilherme AI

- Preservar React, Express, worker Python, SQLite, Ollama e SearXNG, sem adicionar uma plataforma completa ou banco vetorial obrigatório.
- Remover a duplicação de páginas web no contexto enviado ao modelo e limitar evidências para proteger a janela de contexto local.
- Executar consultas web relacionadas e leitura de fontes em paralelo, com limites de concorrência e número de páginas.
- Abrir respostas da IA num leitor lateral com várias abas, mantendo o histórico original da conversa.
- Usar instruções de resposta mais claras para distinguir fatos e inferências, citar fontes existentes e adequar a estrutura ao pedido.
- Manter operações intensivas e integrações opcionais fora do caminho padrão do chat.

Autor: Manus AI

## Referências

[1]: https://open-jarvis.github.io/OpenJarvis/architecture/overview/ "OpenJarvis Architecture Overview"
[2]: https://open-jarvis.github.io/OpenJarvis/user-guide/deep-research/ "OpenJarvis Deep Research"
[3]: https://github.com/open-jarvis/OpenJarvis/blob/main/README.md "OpenJarvis README"
[4]: https://docs.openwebui.com/features/chat-conversations/web-search/ "Open WebUI Web Search"
[5]: https://docs.openwebui.com/features/workspace/knowledge/ "Open WebUI Knowledge Bases and Document Chat"
[6]: https://docs.openwebui.com/features/notes/ "Open WebUI Notes"
[7]: https://docs.openwebui.com/features/chat-conversations/chat-features/code-execution/ "Open WebUI Code Execution"
[8]: https://github.com/ItzCrazyKns/Perplexica/blob/v1.10.0/README.md "Perplexica README at version 1.10.0"
[9]: https://github.com/ItzCrazyKns/Perplexica/blob/v1.10.0/docs/API/SEARCH.md "Perplexica Search API at version 1.10.0"
[10]: https://github.com/ItzCrazyKns/Perplexica/discussions/680 "Perplexica version 1.10.0 release announcement"
[11]: https://www.librechat.ai/docs/features/web_search "LibreChat Web Search"
[12]: https://www.librechat.ai/docs/features/artifacts "LibreChat Artifacts"
[13]: https://www.librechat.ai/docs/features/rag_api "LibreChat RAG API"
[14]: https://www.librechat.ai/docs/features/code_interpreter "LibreChat Code Interpreter"
[15]: https://docs.anythingllm.com/chatting-with-documents/introduction "AnythingLLM Using Documents"
[16]: https://docs.anythingllm.com/agent/setup "AnythingLLM Setting up AI Agents"
[17]: https://docs.anythingllm.com/installation-desktop/system-requirements "AnythingLLM System Requirements"
