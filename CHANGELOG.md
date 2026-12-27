# Changelog

## [0.2.0](https://github.com/chenhunghan/fi-pollen-mcp-app/compare/fi-pollen-mcp-app-v0.1.2...fi-pollen-mcp-app-v0.2.0) (2026-12-27)


### Features

* **public:** a server for everybody, without a sign-in ([#6](https://github.com/chenhunghan/fi-pollen-mcp-app/issues/6)) ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))


### Bug Fixes

* a day of the model that's known in part says how many hours it's from, and that the rest isn't known ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a day with only one hour missing says so too ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a level that's missing for one place never stands without its warning ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a monitor's archive that can't be read no longer uses up the hour of the others ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a request that was lost isn't sent again once its question has taken too long ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a slow or silent source no longer makes a question take longer than an assistant waits ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a source that's down is asked less often, and a bad Swedish station doesn't close the others ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* a winter bulletin that lacks a place isn't taken for one without levels ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* an answer that ran out during a long wait isn't told as the last one ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* in winter "that's usual" is said only when the newest bulletin's text and levels were both read ([#8](https://github.com/chenhunghan/fi-pollen-mcp-app/issues/8)) ([a52990f](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/a52990fbd65d2e62c8a9f2660415c5353d8ce7e6))
* in winter an answer says that an old bulletin is usual then, and that this isn't "no pollen" ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* on a computer, a question that has ended no longer holds up the next one ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* one monitor that's away no longer uses up the requests of the others ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* one place that always fails no longer closes Open-Meteo for all the others ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))
* pollen_conifers says that it tells only Norkko's paragraphs about conifers ([3851084](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/385108434717fb20cee410779ee2b2bc33f0d67d))

## [0.1.2](https://github.com/chenhunghan/fi-pollen-mcp-app/compare/fi-pollen-mcp-app-v0.1.1...fi-pollen-mcp-app-v0.1.2) (2026-12-26)


### Bug Fixes

* **muse:** leave the list of tools to the server ([#4](https://github.com/chenhunghan/fi-pollen-mcp-app/issues/4)) ([c18ec46](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/c18ec46a234e483a7ffd119de73e2a70ecfcd3ed))

## [0.1.1](https://github.com/chenhunghan/fi-pollen-mcp-app/compare/fi-pollen-mcp-app-v0.1.0...fi-pollen-mcp-app-v0.1.1) (2026-12-25)


### Bug Fixes

* list each release in the official MCP registry ([#2](https://github.com/chenhunghan/fi-pollen-mcp-app/issues/2)) ([fd71ef0](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/fd71ef01bc20b8c6291faaef8b538c693185a845))

## 0.1.0 (2026-12-25)


### Features

* pollen in Finland for AI assistants ([e6509a7](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/e6509a7f6caf7cc682c6661a5e44ee9dfdc0e0dc))


### Bug Fixes

* dashes and quotes in Norkko's text aren't lost on Node.js 22 ([7c0d8ec](https://github.com/chenhunghan/fi-pollen-mcp-app/commit/7c0d8ecf61b33fa0882c53357aefbbc2d920ebe4))
