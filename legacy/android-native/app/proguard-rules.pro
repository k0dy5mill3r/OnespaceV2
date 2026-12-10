# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class app.onespace.**$$serializer { *; }
-keepclassmembers class app.onespace.** { *** Companion; }
-keepclasseswithmembers class app.onespace.** { kotlinx.serialization.KSerializer serializer(...); }
