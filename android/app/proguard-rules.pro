# App-specific R8 keep rules. Libraries ship their own consumer rules.

# JLaTeXMath looks up its macro handlers and font tables by name.
-keep class org.scilab.forge.jlatexmath.** { *; }
-keep class ru.noties.jlatexmath.** { *; }

# tm4e fills grammar and theme objects reflectively from their JSON, and
# its regex engine, joni, loads encodings by name.
-keep class org.eclipse.tm4e.** { *; }
-keep class org.joni.** { *; }
-keep class org.jcodings.** { *; }

# The rest of sora's editor, which tm4e is packaged with, is unused.
-dontwarn io.github.rosemoe.**
