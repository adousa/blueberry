import * as React from 'react'
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { ArrowUp, Plus, Paperclip, ChevronDown, ChevronRight, X, AlertTriangle, Terminal } from 'lucide-react'
import { useChat, type ToolExecution, type Message } from '../contexts/ChatContext'
import { cn } from '@common/lib/utils'
import { Button } from '@common/components/Button'

// ─── Error Boundary ───

interface ErrorBoundaryProps {
    children: React.ReactNode
}
interface ErrorBoundaryState {
    hasError: boolean
    error?: Error
}

class ChatErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
    constructor(props: ErrorBoundaryProps) {
        super(props)
        this.state = { hasError: false }
    }
    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { hasError: true, error }
    }
    render(): React.ReactNode {
        if (this.state.hasError) {
            return (
                <div className="flex items-center gap-2 p-4 text-sm text-destructive bg-destructive/10 rounded-lg m-4">
                    <AlertTriangle className="size-4 shrink-0" />
                    <div>
                        <p className="font-medium">Something went wrong rendering the chat.</p>
                        <p className="text-muted-foreground mt-1">{this.state.error?.message}</p>
                        <button
                            onClick={() => this.setState({ hasError: false, error: undefined })}
                            className="text-primary underline mt-2"
                        >
                            Try again
                        </button>
                    </div>
                </div>
            )
        }
        return this.props.children
    }
}

// ─── Auto-scroll hook ───

const useAutoScroll = (messages: Message[]) => {
    const scrollRef = useRef<HTMLDivElement>(null)
    const prevCount = useRef(0)

    useLayoutEffect(() => {
        if (messages.length > prevCount.current) {
            setTimeout(() => {
                scrollRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'end'
                })
            }, 100)
        }
        prevCount.current = messages.length
    }, [messages.length])

    return scrollRef
}

// ─── Code Execution Block ───

const CodeExecutionBlock: React.FC<{ execution: ToolExecution }> = ({ execution }) => {
    const [expanded, setExpanded] = useState(false)
    const { call, result } = execution
    const code = call.input?.code || ''
    const isRunning = !result

    return (
        <div className="my-3 rounded-lg border border-border overflow-hidden bg-muted/30">
            <button
                onClick={() => setExpanded(!expanded)}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/50 transition-colors"
            >
                <Terminal className="size-3.5" />
                <span className="flex-1 text-left">
                    {isRunning ? 'Running Python...' : 'Python Code'}
                    {result?.executionTimeMs ? ` (${(result.executionTimeMs / 1000).toFixed(1)}s)` : ''}
                </span>
                {isRunning && (
                    <span className="size-2 rounded-full bg-amber-400 animate-pulse" />
                )}
                {result?.error && (
                    <span className="size-2 rounded-full bg-red-500" />
                )}
                {result && !result.error && (
                    <span className="size-2 rounded-full bg-green-500" />
                )}
                {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>

            {expanded && (
                <div className="border-t border-border">
                    {/* Code */}
                    <div className="px-3 py-2">
                        <pre className="text-xs overflow-x-auto whitespace-pre-wrap font-mono text-foreground/80">
                            {code}
                        </pre>
                    </div>

                    {/* Stdout */}
                    {result?.stdout && (
                        <div className="border-t border-border px-3 py-2">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Output</p>
                            <pre className="text-xs overflow-x-auto whitespace-pre-wrap font-mono text-green-600 dark:text-green-400">
                                {result.stdout}
                            </pre>
                        </div>
                    )}

                    {/* Stderr */}
                    {result?.stderr && (
                        <div className="border-t border-border px-3 py-2">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Stderr</p>
                            <pre className="text-xs overflow-x-auto whitespace-pre-wrap font-mono text-amber-600 dark:text-amber-400">
                                {result.stderr}
                            </pre>
                        </div>
                    )}

                    {/* Error */}
                    {result?.error && (
                        <div className="border-t border-border px-3 py-2">
                            <p className="text-[10px] uppercase tracking-wider text-destructive mb-1">Error</p>
                            <pre className="text-xs overflow-x-auto whitespace-pre-wrap font-mono text-destructive">
                                {result.error}
                            </pre>
                        </div>
                    )}
                </div>
            )}

        </div>
    )
}

// ─── Sandbox Loading Banner ───

const STAGE_LABELS: Record<string, string> = {
    'finding-python': 'Detecting Python...',
    'creating-venv': 'Setting up Python environment...',
    'installing-packages': 'Installing data analysis packages (first launch only)...',
    'starting': 'Starting sandbox...',
    'error': 'Sandbox error',
}

const SandboxLoadingBanner: React.FC<{ stage: string | null; detail?: string }> = ({ stage, detail }) => {
    if (!stage || stage === 'ready') return null

    const isError = stage === 'error'
    const label = detail || STAGE_LABELS[stage] || stage.replace(/-/g, ' ')

    return (
        <div className={`mx-4 mb-2 px-3 py-2 rounded-lg flex items-center gap-2 text-xs animate-fade-in ${
            isError
                ? 'bg-destructive/10 border border-destructive/20 text-destructive'
                : 'bg-primary/5 border border-primary/10 text-muted-foreground'
        }`}>
            {isError
                ? <span className="size-2 rounded-full bg-destructive" />
                : <span className="size-2 rounded-full bg-primary animate-pulse" />
            }
            <span>{label}</span>
        </div>
    )
}

// ─── User Message Component ───

const UserMessage: React.FC<{ content: string }> = ({ content }) => (
    <div className="relative max-w-[85%] ml-auto animate-fade-in">
        <div className="bg-muted dark:bg-muted/50 rounded-3xl px-6 py-4">
            <div className="text-foreground" style={{ whiteSpace: 'pre-wrap' }}>
                {content}
            </div>
        </div>
    </div>
)

// ─── Streaming Text Component ───

const StreamingText: React.FC<{ content: string }> = ({ content }) => {
    const [displayedContent, setDisplayedContent] = useState('')
    const [currentIndex, setCurrentIndex] = useState(0)

    useEffect(() => {
        if (currentIndex < content.length) {
            const timer = setTimeout(() => {
                setDisplayedContent(content.slice(0, currentIndex + 1))
                setCurrentIndex(currentIndex + 1)
            }, 10)
            return () => clearTimeout(timer)
        }
        return undefined
    }, [content, currentIndex])

    return (
        <div className="whitespace-pre-wrap text-foreground">
            {displayedContent}
            {currentIndex < content.length && (
                <span className="inline-block w-2 h-5 bg-primary/60 dark:bg-primary/40 ml-0.5 animate-pulse" />
            )}
        </div>
    )
}

// ─── Markdown Renderer Component ───

const Markdown: React.FC<{ content: string }> = ({ content }) => (
    <div className="prose prose-sm dark:prose-invert max-w-none 
                    prose-headings:text-foreground prose-p:text-foreground 
                    prose-strong:text-foreground prose-ul:text-foreground 
                    prose-ol:text-foreground prose-li:text-foreground
                    prose-a:text-primary hover:prose-a:underline
                    prose-code:bg-muted prose-code:px-1 prose-code:py-0.5 
                    prose-code:rounded prose-code:text-sm prose-code:text-foreground
                    prose-pre:bg-muted dark:prose-pre:bg-muted/50 prose-pre:p-3 
                    prose-pre:rounded-lg prose-pre:overflow-x-auto">
        <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            components={{
                code: ({ className, children, ...props }) => {
                    const inline = !className
                    return inline ? (
                        <code className="bg-muted dark:bg-muted/50 px-1 py-0.5 rounded text-sm text-foreground" {...props}>
                            {children}
                        </code>
                    ) : (
                        <code className={className} {...props}>
                            {children}
                        </code>
                    )
                },
                a: ({ children, href }) => (
                    <a
                        href={href}
                        className="text-primary hover:underline"
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        {children}
                    </a>
                ),
            }}
        >
            {content}
        </ReactMarkdown>
    </div>
)

// ─── Assistant Message Component ───

const AssistantMessage: React.FC<{
    content: string
    isStreaming?: boolean
    toolExecutions?: ToolExecution[]
}> = ({ content, isStreaming, toolExecutions }) => (
    <div className="relative w-full animate-fade-in">
        <div className="py-1">
            {toolExecutions && toolExecutions.length > 0 && (
                toolExecutions.map((exec, idx) => (
                    <CodeExecutionBlock key={exec.call.toolCallId || idx} execution={exec} />
                ))
            )}
            {content && (
                isStreaming ? (
                    <StreamingText content={content} />
                ) : (
                    <Markdown content={content} />
                )
            )}
        </div>
    </div>
)

// ─── Loading Indicator ───

const LoadingIndicator: React.FC = () => {
    const [isVisible, setIsVisible] = useState(false)

    useEffect(() => {
        setIsVisible(true)
    }, [])

    return (
        <div className={cn(
            "transition-transform duration-300 ease-in-out",
            isVisible ? "scale-100" : "scale-0"
        )}>
            ...
        </div>
    )
}

// ─── File Pills ───

const FilePills: React.FC<{
    files: File[]
    onRemove: (index: number) => void
}> = ({ files, onRemove }) => {
    if (files.length === 0) return null

    return (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2">
            {files.map((f, idx) => (
                <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-primary/10 text-primary"
                >
                    {f.name}
                    <button onClick={() => onRemove(idx)} className="hover:text-destructive">
                        <X className="size-3" />
                    </button>
                </span>
            ))}
        </div>
    )
}

// ─── Chat Input Component ───

const ChatInput: React.FC<{
    onSend: (message: string) => void
    onFilesSelected: (files: File[]) => void
    pendingFiles: File[]
    onRemoveFile: (index: number) => void
    disabled: boolean
}> = ({ onSend, onFilesSelected, pendingFiles, onRemoveFile, disabled }) => {
    const [value, setValue] = useState('')
    const [isFocused, setIsFocused] = useState(false)
    const [isDragging, setIsDragging] = useState(false)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto'
            const scrollHeight = textareaRef.current.scrollHeight
            const newHeight = Math.min(scrollHeight, 200)
            textareaRef.current.style.height = `${newHeight}px`
        }
    }, [value])

    const handleSubmit = () => {
        if (value.trim() && !disabled) {
            onSend(value.trim())
            setValue('')
            if (textareaRef.current) {
                textareaRef.current.style.height = '24px'
            }
        }
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            handleSubmit()
        }
    }

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length > 0) onFilesSelected(files)
    }, [onFilesSelected])

    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(true)
    }, [])

    const handleDragLeave = useCallback(() => {
        setIsDragging(false)
    }, [])

    return (
        <div
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            className={cn(
                "w-full border p-3 rounded-3xl bg-background dark:bg-secondary",
                "shadow-chat animate-spring-scale outline-none transition-all duration-200",
                isFocused ? "border-primary/20 dark:border-primary/30" : "border-border",
                isDragging && "border-primary/50 bg-primary/5"
            )}
        >
            <FilePills files={pendingFiles} onRemove={onRemoveFile} />

            {isDragging && (
                <div className="px-3 py-4 text-center text-xs text-primary">
                    Drop files here to upload
                </div>
            )}

            <div className="w-full px-3 py-2">
                <div className="w-full flex items-start gap-3">
                    <div className="relative flex-1 overflow-hidden">
                        <textarea
                            ref={textareaRef}
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => setIsFocused(false)}
                            onKeyDown={handleKeyDown}
                            placeholder="Send a message..."
                            className="w-full resize-none outline-none bg-transparent 
                                     text-foreground placeholder:text-muted-foreground
                                     min-h-[24px] max-h-[200px]"
                            rows={1}
                            style={{ lineHeight: '24px' }}
                        />
                    </div>
                </div>
            </div>

            <div className="w-full flex items-center gap-1.5 px-1 mt-2 mb-1">
                <button
                    onClick={() => fileInputRef.current?.click()}
                    className="size-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                    title="Attach files"
                >
                    <Paperclip className="size-4" />
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                        const files = Array.from(e.target.files || [])
                        if (files.length > 0) onFilesSelected(files)
                        e.target.value = ''
                    }}
                />
                <div className="flex-1" />
                <button
                    onClick={handleSubmit}
                    disabled={disabled || !value.trim()}
                    className={cn(
                        "size-9 rounded-full flex items-center justify-center",
                        "transition-all duration-200",
                        "bg-primary text-primary-foreground",
                        "hover:opacity-80 disabled:opacity-50"
                    )}
                >
                    <ArrowUp className="size-5" />
                </button>
            </div>
        </div>
    )
}

// ─── Conversation Turn Component ───

interface ConversationTurn {
    user?: Message
    assistant?: Message
}

const ConversationTurnComponent: React.FC<{
    turn: ConversationTurn
    isLoading?: boolean
}> = ({ turn, isLoading }) => (
    <div className="pt-12 flex flex-col gap-8">
        {turn.user && <UserMessage content={turn.user.content} />}
        {turn.assistant && (
            <AssistantMessage
                content={turn.assistant.content}
                isStreaming={turn.assistant.isStreaming}
                toolExecutions={turn.assistant.toolExecutions}
            />
        )}
        {isLoading && (
            <div className="flex justify-start">
                <LoadingIndicator />
            </div>
        )}
    </div>
)

// ─── Main Chat Component ───

const ChatInner: React.FC = () => {
    const { messages, isLoading, sendMessage, clearChat, sandboxStage, sandboxDetail, sandboxFiles, uploadFiles } = useChat()
    const scrollRef = useAutoScroll(messages)
    const [pendingFiles, setPendingFiles] = useState<File[]>([])

    const handleFilesSelected = useCallback((files: File[]) => {
        setPendingFiles(prev => [...prev, ...files])
    }, [])

    const handleRemoveFile = useCallback((index: number) => {
        setPendingFiles(prev => prev.filter((_, i) => i !== index))
    }, [])

    const handleSend = useCallback(async (message: string) => {
        if (pendingFiles.length > 0) {
            await uploadFiles(pendingFiles)
            setPendingFiles([])
        }
        await sendMessage(message)
    }, [pendingFiles, uploadFiles, sendMessage])

    const conversationTurns: ConversationTurn[] = []
    for (let i = 0; i < messages.length; i++) {
        if (messages[i].role === 'user') {
            const turn: ConversationTurn = { user: messages[i] }
            if (messages[i + 1]?.role === 'assistant') {
                turn.assistant = messages[i + 1]
                i++
            }
            conversationTurns.push(turn)
        } else if (messages[i].role === 'assistant' &&
            (i === 0 || messages[i - 1]?.role !== 'user')) {
            conversationTurns.push({ assistant: messages[i] })
        }
    }

    const showLoadingAfterLastTurn = isLoading &&
        messages[messages.length - 1]?.role === 'user'

    return (
        <div className="flex flex-col h-full bg-background">
            <SandboxLoadingBanner stage={sandboxStage} detail={sandboxDetail} />

            <div className="flex-1 overflow-y-auto">
                <div className="h-8 max-w-3xl mx-auto px-4">
                    {messages.length > 0 && (
                        <Button
                            onClick={clearChat}
                            title="Start new chat"
                            variant="ghost"
                        >
                            <Plus className="size-4" />
                            New Chat
                        </Button>
                    )}
                </div>

                <div className="pb-4 relative max-w-3xl mx-auto px-4">
                    {messages.length === 0 ? (
                        <div className="flex items-center justify-center h-full min-h-[400px]">
                            <div className="text-center animate-fade-in max-w-md mx-auto gap-2 flex flex-col">
                                <h3 className="text-2xl font-bold">🫐</h3>
                                <p className="text-muted-foreground text-sm">
                                    Press ⌘E to toggle the sidebar
                                </p>
                            </div>
                        </div>
                    ) : (
                        <>
                            {conversationTurns.map((turn, index) => (
                                <ConversationTurnComponent
                                    key={`turn-${index}`}
                                    turn={turn}
                                    isLoading={
                                        showLoadingAfterLastTurn &&
                                        index === conversationTurns.length - 1
                                    }
                                />
                            ))}
                        </>
                    )}

                    <div ref={scrollRef} />
                </div>
            </div>

            {/* Sandbox files indicator */}
            {sandboxFiles.length > 0 && (
                <div className="px-4 pb-1">
                    <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                        <span className="font-medium">Sandbox:</span>
                        {sandboxFiles.map(f => (
                            <span key={f} className="bg-muted px-1.5 py-0.5 rounded">{f}</span>
                        ))}
                    </div>
                </div>
            )}

            <div className="p-4">
                <ChatInput
                    onSend={handleSend}
                    onFilesSelected={handleFilesSelected}
                    pendingFiles={pendingFiles}
                    onRemoveFile={handleRemoveFile}
                    disabled={isLoading}
                />
            </div>
        </div>
    )
}

export const Chat: React.FC = () => (
    <ChatErrorBoundary>
        <ChatInner />
    </ChatErrorBoundary>
)
