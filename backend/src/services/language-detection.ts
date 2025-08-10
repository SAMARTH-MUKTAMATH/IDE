// src/services/language-detection.ts
import { ModelOperations } from "@vscode/vscode-languagedetection";

export interface LanguageDetectionResult {
  language: string;
  confidence: number;
  method: 'extension' | 'ml' | 'content-pattern' | 'shebang' | 'fallback';
}

export class LanguageDetectionService {
  private modelOperations: ModelOperations;
  private isInitialized = false;
  private detectionCache = new Map<string, LanguageDetectionResult>();

  constructor() {
    this.modelOperations = new ModelOperations();
  }

  async initialize(): Promise<void> {
    if (!this.isInitialized) {
      try {
        // Initialize the ML model with a small test
        await this.modelOperations.runModel("console.log('test');");
        this.isInitialized = true;
        console.log('✅ Language detection ML model initialized');
      } catch (error) {
        console.warn('⚠️ Failed to initialize ML language detection:', error);
        // Continue without ML - other methods will still work
      }
    }
  }

  async detectLanguage(
    content: string, 
    filename?: string
  ): Promise<LanguageDetectionResult> {
    // Create cache key
    const cacheKey = `${filename || 'no-file'}-${content.substring(0, 100)}`;
    
    if (this.detectionCache.has(cacheKey)) {
      return this.detectionCache.get(cacheKey)!;
    }

    const result = await this.performDetection(content, filename);
    
    // Cache the result
    if (this.detectionCache.size > 100) {
      // Clear cache if it gets too large
      this.detectionCache.clear();
    }
    this.detectionCache.set(cacheKey, result);
    
    return result;
  }

  private async performDetection(content: string, filename?: string): Promise<LanguageDetectionResult> {
    // Method 1: File extension (highest confidence)
    if (filename) {
      const extensionResult = this.detectByExtension(filename);
      if (extensionResult) {
        return {
          language: extensionResult,
          confidence: 0.95,
          method: 'extension'
        };
      }
    }

    // Method 2: Shebang detection
    if (content) {
      const shebangResult = this.detectByShebang(content);
      if (shebangResult) {
        return {
          language: shebangResult,
          confidence: 0.9,
          method: 'shebang'
        };
      }
    }

    // Method 3: Content patterns (quick heuristics)
    if (content && content.length > 10) {
      const patternResult = this.detectByContentPatterns(content);
      if (patternResult) {
        return {
          language: patternResult,
          confidence: 0.7,
          method: 'content-pattern'
        };
      }
    }

    // Method 4: ML model (most accurate for complex cases)
    if (content && content.length > 20 && this.isInitialized) {
      try {
        const results = await this.modelOperations.runModel(content);
        
        if (results && results.length > 0) {
          const bestMatch = results[0];
          const normalizedLanguage = this.normalizeLanguageId(bestMatch.languageId);
          
          return {
            language: normalizedLanguage,
            confidence: bestMatch.confidence,
            method: 'ml'
          };
        }
      } catch (error) {
        console.warn('ML language detection failed:', error);
      }
    }

    // Fallback
    return {
      language: 'plaintext',
      confidence: 0.1,
      method: 'fallback'
    };
  }

  private detectByExtension(filename: string): string | null {
    const extensionMap: Record<string, string> = {
      // Web Technologies
      '.js': 'javascript',
      '.mjs': 'javascript',
      '.jsx': 'javascriptreact',
      '.ts': 'typescript',
      '.tsx': 'typescriptreact',
      '.html': 'html',
      '.htm': 'html',
      '.css': 'css',
      '.scss': 'scss',
      '.sass': 'sass',
      '.less': 'less',
      '.vue': 'vue',
      '.svelte': 'svelte',
      
      // Backend Languages
      '.py': 'python',
      '.pyw': 'python',
      '.java': 'java',
      '.cpp': 'cpp',
      '.cxx': 'cpp',
      '.cc': 'cpp',
      '.c': 'c',
      '.cs': 'csharp',
      '.php': 'php',
      '.rb': 'ruby',
      '.go': 'go',
      '.rs': 'rust',
      '.swift': 'swift',
      '.kt': 'kotlin',
      '.scala': 'scala',
      
      // Data & Config
      '.json': 'json',
      '.xml': 'xml',
      '.yml': 'yaml',
      '.yaml': 'yaml',
      '.md': 'markdown',
      '.sql': 'sql',
      '.sh': 'shellscript',
      '.bash': 'shellscript',
      '.zsh': 'shellscript',
      '.ps1': 'powershell',
      
      // Other
      '.dockerfile': 'dockerfile',
      '.r': 'r',
      '.R': 'r',
      '.pl': 'perl',
      '.lua': 'lua',
      '.dart': 'dart',
      '.elm': 'elm'
    };

    const extension = filename.toLowerCase().substring(filename.lastIndexOf('.'));
    return extensionMap[extension] || null;
  }

  private detectByShebang(content: string): string | null {
    const firstLine = content.split('\n')[0];
    if (!firstLine.startsWith('#!')) return null;

    const shebangMap: Record<string, string> = {
      'python': 'python',
      'python3': 'python',
      'node': 'javascript',
      'ruby': 'ruby',
      'bash': 'shellscript',
      'sh': 'shellscript',
      'zsh': 'shellscript',
      'php': 'php',
      'perl': 'perl'
    };

    for (const [interpreter, language] of Object.entries(shebangMap)) {
      if (firstLine.includes(interpreter)) {
        return language;
      }
    }

    return null;
  }

  private detectByContentPatterns(content: string): string | null {
    const patterns: Array<{regex: RegExp, language: string}> = [
      // HTML
      { regex: /<html|<head|<body|<!DOCTYPE/i, language: 'html' },
      
      // CSS
      { regex: /\{[^}]*(?:color|background|margin|padding|font):/i, language: 'css' },
      
      // JSON
      { regex: /^\s*[\{\[][\s\S]*[\}\]]\s*$/m, language: 'json' },
      
      // Dockerfile
      { regex: /^FROM\s+\w+/m, language: 'dockerfile' },
      
      // Python
      { regex: /def\s+\w+\s*\(|import\s+\w+|from\s+\w+\s+import/m, language: 'python' },
      
      // JavaScript/TypeScript
      { regex: /function\s+\w+\s*\(|const\s+\w+\s*=|let\s+\w+\s*=/m, language: 'javascript' },
      
      // SQL
      { regex: /SELECT\s+.*FROM|INSERT\s+INTO|UPDATE\s+.*SET/i, language: 'sql' }
    ];

    for (const pattern of patterns) {
      if (pattern.regex.test(content)) {
        return pattern.language;
      }
    }

    return null;
  }

  private normalizeLanguageId(vscodeLanguageId: string): string {
    const languageMap: Record<string, string> = {
      'ts': 'typescript',
      'js': 'javascript',
      'py': 'python',
      'cpp': 'cpp',
      'c': 'c',
      'java': 'java',
      'cs': 'csharp',
      'php': 'php',
      'rb': 'ruby',
      'go': 'go',
      'rs': 'rust',
      'swift': 'swift',
      'kt': 'kotlin',
      'html': 'html',
      'css': 'css',
      'json': 'json',
      'md': 'markdown',
      'sql': 'sql',
      'sh': 'shellscript'
    };

    return languageMap[vscodeLanguageId] || vscodeLanguageId;
  }

  // Manual language override methods
  setLanguageOverride(filepath: string, language: string): void {
    try {
      // Store in memory for server-side usage
      this.detectionCache.set(`override-${filepath}`, {
        language,
        confidence: 1.0,
        method: 'extension'
      });
    } catch (error) {
      console.warn('Failed to save language override:', error);
    }
  }

  getLanguageOverride(filepath: string): string | null {
    try {
      const override = this.detectionCache.get(`override-${filepath}`);
      return override ? override.language : null;
    } catch (error) {
      console.warn('Failed to get language override:', error);
      return null;
    }
  }
}
